import { findServiceAccessOrThrow } from '~/modules/llms/vendors/vendor.helpers';
import { ortWebToolsToAixModel } from '~/modules/llms/vendors/openrouter/openrouter.webtools';

import { vertexLinksResolveFragments } from '~/modules/google/vertexai.client';

import type { Immutable } from '~/common/types/immutable.types';
import type { MaybePromise } from '~/common/types/useful.types';
import { AIVndAntInlineFilesPolicy, getVndAntInlineFiles, getVndGeminiVertexLinks } from '~/common/stores/store-ai';
import { AudioPlayer } from '~/common/util/audio/AudioPlayer';
import { DLLM, DLLMId, LLM_IF_GEM_Interactions, LLM_IF_NoTemperature, LLM_IF_OAI_Responses, LLM_IF_Outputs_Audio, LLM_IF_Outputs_Image, LLM_IF_Outputs_NoText } from '~/common/stores/llms/llms.types';
import { DMessage, DMessageGenerator, DMessageId, createGeneratorAIX_AutoLabel } from '~/common/stores/chat/chat.message';
import { type DMessageTerminalOutcome, messageTerminalOutcome } from '~/common/stores/chat/chat.message.outcome';
import { DMetricsChatGenerate_Lg, DMetricsChatGenerate_Md, metricsChatGenerateLgToMd, metricsComputeChatGenerateCostsMd, } from '~/common/stores/metrics/metrics.chatgenerate';
import { DModelParameterValues, getAllModelParameterValues } from '~/common/stores/llms/llms.parameters';
import { apiAsync, apiStream } from '~/common/util/trpc.client';
import { applyAIBlockPoliciesToMessages } from '~/common/stores/chat/apply/history.apply.ai-block-policies';
import { createAixIssueContentFragment, DMessageContentFragment, DMessageVoidFragment, fragmentFailureText } from '~/common/stores/chat/chat.fragments';
import { findLLMOrThrow } from '~/common/stores/llms/store-llms';
import type { AIVndOaiBeamSandboxPolicy } from '~/common/stores/store-ai';
import { getAixInspectorEnabled } from '~/common/stores/store-ui';
import { getLabsLosslessImages } from '~/common/stores/store-ux-labs';
import { llmChatPricing_multipliedFromParams } from '~/common/stores/llms/llms.pricing';
import { metricsStoreAddChatGenerate } from '~/common/stores/metrics/store-metrics';
import { streamingUpdatePacer } from '~/common/util/updatePacer';
import { stripUndefined } from '~/common/util/objectUtils';
import { videoPlayObjectUrl } from '~/common/util/video/videoPlayManaged';
import { wakeLockHold } from '~/common/util/screenWakeLock';
import { webGeolocationCached } from '~/common/util/webGeolocationUtils';


// NOTE: pay particular attention to the "import type", as this is importing from the server-side Zod definitions
import type { AixAPI_Access, AixAPI_ConnectionOptions_ChatGenerate, AixAPI_Context_ChatGenerate, AixAPI_Model, AixAPIChatGenerate_Request, AixTools_ToolDefinition, AixTools_ToolsPolicy } from '../server/api/aix.wiretypes';

import { aixIssue, aixIssueFails, aixIssuePlainText } from '../shared/aix.issues';

import { AixStreamRetry } from './aix.client.retry';
import { ReassemblerParticleTransforms, ContentReassembler } from './ContentReassembler';
import { type AixCGR_AssistantImages, aixCGR_ChatSequence_FromDMessagesOrThrow, aixCGR_FromSimpleText, aixCGR_SystemMessage_FromDMessageOrThrow, AixChatGenerate_TextMessages, clientHotFixGenerateRequest_ApplyAll } from './aix.client.chatGenerateRequest';
import { aixClassifyStreamingError, AixIssueThrow } from './aix.client.errors';
import { aixClientDebuggerGetRBO, getAixDebuggerNoStreaming } from './debugger/memstore-aix-client-debugger';
import { createClientAnthropicFileInlineTransform } from './aix.client.transform-antFileInline';


// configuration
export const DEBUG_PARTICLES = false;


/** A Gemini image model continues from its own latest image answer; any other model gets the assistant's images plain. */
function _assistantImagesFor(llm: DLLM): AixCGR_AssistantImages {
  return llm.vId === 'googleai' && llm.interfaces.includes(LLM_IF_Outputs_Image) ? 'gemini-latest-signed' : 'plain';
}


export function aixCreateChatGenerateContext(name: AixAPI_Context_ChatGenerate['name'], ref: string | '_DEV_'): AixAPI_Context_ChatGenerate {
  return { method: 'chat-generate', name, ref };
}


/**
 * [CSF] Load the client-side-fetch executor module with a uniform error surface.
 * ES modules are cached by the loader, so repeated calls are cheap (no re-fetch, no re-evaluate).
 * Throws with a clear "Direct connection unsuccessful: ..." on chunk-load failure (preserves .cause).
 */
async function _loadCsfModuleOrThrow(): Promise<typeof import('./aix.client.direct-chatGenerate')> {
  try {
    return await import('./aix.client.direct-chatGenerate');
  } catch (error) {
    const message = (error as any)?.message || 'unknown loading error';
    throw new AixIssueThrow(`Direct connection unsuccessful: ${message}`, aixIssue('aix-load', 'failed', { detail: message }), { cause: error });
  }
}

/**
 * The parameter values one request is built from, last wins: model defaults, the user's (or a persona/chat replacement), per-call writes.
 * One object feeds the model, the hotfixes and the cost, so the cost follows what was sent.
 */
function _aixResolveLLMParametersForClient(llm: DLLM, clientOptions: Pick<AixClientOptions, 'llmUserParametersReplacement' | 'llmParamsWrite'> | undefined): DModelParameterValues {
  const llmParameters = getAllModelParameterValues(llm.initialParameters, clientOptions?.llmUserParametersReplacement ?? llm.userParameters);
  return !clientOptions?.llmParamsWrite ? llmParameters : { ...llmParameters, ...clientOptions.llmParamsWrite, llmRef: llmParameters.llmRef }; // a per-call write never retargets the model
}

export function aixCreateModelFromLLMParameters(
  llmParameters: DModelParameterValues, // the request's resolved values, from _aixResolveLLMParametersForClient
  llmInterfaces: DLLM['interfaces'],
  debugLlmId: string,
): AixAPI_Model {

  // destructure input
  const {
    llmRef, llmTemperature, llmResponseTokens, llmTopP, llmForceNoStream,
    llmVndAntEffort, llmVndGemEffort, llmVndOaiEffort, llmVndMiscEffort,
    llmVndAntCodeSandbox, llmVndAntInfSpeed, llmVndAntSkills, llmVndAntThinkingBudget, llmVndAntWebDynamic, llmVndAntWebFetch, llmVndAntWebFetchMaxUses, llmVndAntWebSearch, llmVndAntWebSearchMaxUses,
    llmVndBedrockAPI,
    llmVndDeepseekReadUrl, llmVndDeepseekWebSearch,
    llmVndGeminiAgentViz, llmVndGeminiAspectRatio, llmVndGeminiImageSize, llmVndGeminiCodeExecution, llmVndGeminiComputerUse, llmVndGeminiGoogleSearch, llmVndGeminiMediaResolution, llmVndGeminiThinkingBudget, llmVndGeminiUrlContext,
    // llmVndMoonshotWebSearch,
    llmVndOaiPersistent, llmVndOaiReasoningMode, llmVndOaiRestoreMarkdown, llmVndOaiServiceTier, llmVndOaiVerbosity, llmVndOaiWebSearchContext, llmVndOaiWebSearchGeolocation, llmVndOaiImageGeneration, llmVndOaiCodeInterpreter,
    llmVndOrtWebFetch, llmVndOrtWebSearch, llmVndOrtWebToolsAdvanced,
    llmVndPerplexityDateFilter, llmVndPerplexitySearchMode,
    llmVndXaiCodeExecution, llmVndXaiSearchInterval, llmVndXaiWebSearch, llmVndXaiXSearch, llmVndXaiXSearchHandles,
  } = llmParameters;

  // llmRef is absolutely required
  if (!llmRef)
    throw new Error(`AIX: Error in configuration for model ${debugLlmId} (missing ref): ${JSON.stringify(llmParameters)}`);

  // Output modalities
  const acceptsOutputs: AixAPI_Model['acceptsOutputs'] = [];
  if (!llmInterfaces.includes(LLM_IF_Outputs_NoText)) acceptsOutputs.push('text');
  if (llmInterfaces.includes(LLM_IF_Outputs_Audio)) acceptsOutputs.push('audio');
  if (llmInterfaces.includes(LLM_IF_Outputs_Image)) acceptsOutputs.push('image');

  // Output APIs
  const llmVndOaiResponsesAPI = llmInterfaces.includes(LLM_IF_OAI_Responses);
  const llmVndGeminiInteractions = llmInterfaces.includes(LLM_IF_GEM_Interactions);

  // Client-side late stage model HotFixes
  // [2026-07-09, OpenAI] effort 'none' unlocks temperature on NoTemperature reasoning models (sweep-verified 0..2 on
  // GPT-5.x at reasoning_effort=none); only OpenAI defs combine the hotfix with llmVndOaiEffort, so the bypass is vendor-scoped
  const hotfixOmitTemperature = llmInterfaces.includes(LLM_IF_NoTemperature) && llmVndOaiEffort !== 'none';

  // User Geolocation
  let userGeolocation: AixAPI_Model['userGeolocation'] | undefined;
  if (llmVndOaiWebSearchGeolocation) {
    const webGeolocation = webGeolocationCached();
    if (webGeolocation) {
      userGeolocation = {
        ...(webGeolocation.city ? { city: webGeolocation.city } : {}),
        ...(webGeolocation.country ? { country: webGeolocation.country } : {}),
        ...(webGeolocation.region ? { region: webGeolocation.region } : {}),
        timezone: webGeolocation.timezone,
      };
    } else
      console.log(`[DEV] AIX: Geolocation is requested for model ${debugLlmId}, but it's not available.`);
  }

  return stripUndefined({
    id: llmRef,
    acceptsOutputs: acceptsOutputs,
    temperature: (hotfixOmitTemperature || llmTemperature === null) ? null : llmTemperature, // strippable
    maxTokens: llmResponseTokens ?? undefined, // strippable - null: like undefined -> strip -> omit the value
    topP: llmTopP, // strippable (likely)
    forceNoStream: llmForceNoStream ? true : undefined, // strippable
    userGeolocation: userGeolocation, // strippable (likely)

    // Cross-provider unified options
    // [OpenAI] persistent reasoning takes the place of the effort level: the two are exclusive on the wire
    reasoningEffort: llmVndOaiPersistent ? undefined : llmVndAntEffort ?? llmVndGemEffort ?? llmVndOaiEffort ?? llmVndMiscEffort, // strippable

    // Anthropic - (vndAntContainerId, vndAntTransformInlineFiles are set in the decorate function)
    ...(llmVndAntThinkingBudget !== undefined ? { vndAntThinkingBudget: llmVndAntThinkingBudget === -1 ? 'adaptive' as const : llmVndAntThinkingBudget } : {}),
    ...(llmVndAntCodeSandbox === 'auto' ? { vndAntCodeSandbox: llmVndAntCodeSandbox } : {}), // standalone server-side code sandbox (Skills/PTC also enable it server-side)
    ...(llmVndAntInfSpeed ? { vndAntInfSpeed: 'fast' } : {}), // any tier (fast_2x/fast_6x/legacy fast) collapses to the wire 'fast'
    ...(llmVndAntSkills ? { vndAntSkills: llmVndAntSkills } : {}),
    ...(llmVndAntWebDynamic ? { vndAntWebDynamic: true } : {}),
    ...(llmVndAntWebFetch === 'auto' ? { vndAntWebFetch: llmVndAntWebFetch, ...(llmVndAntWebFetchMaxUses ? { vndAntWebFetchMaxUses: llmVndAntWebFetchMaxUses } : {}) } : {}),
    ...(llmVndAntWebSearch === 'auto' ? { vndAntWebSearch: llmVndAntWebSearch, ...(llmVndAntWebSearchMaxUses ? { vndAntWebSearchMaxUses: llmVndAntWebSearchMaxUses } : {}) } : {}),

    // Bedrock
    ...(llmVndBedrockAPI ? { vndBedrockAPI: llmVndBedrockAPI } : {}),

    // DeepSeek
    ...(llmVndDeepseekReadUrl === 'auto' ? { vndDeepseekReadUrl: llmVndDeepseekReadUrl } : {}),
    ...(llmVndDeepseekWebSearch === 'auto' ? { vndDeepseekWebSearch: llmVndDeepseekWebSearch } : {}),

    // Gemini
    ...(llmVndGeminiInteractions ? { vndGeminiAPI: 'interactions-agent' } : {}),
    ...(llmVndGeminiAgentViz === 'off' ? { vndGeminiAgentViz: 'off' } : {}), // Deep Research agent_config.visualization - only forward when explicitly disabled
    ...(llmVndGeminiAspectRatio ? { vndGeminiAspectRatio: llmVndGeminiAspectRatio } : {}),
    ...(llmVndGeminiCodeExecution === 'auto' ? { vndGeminiCodeExecution: llmVndGeminiCodeExecution } : {}),
    ...(llmVndGeminiComputerUse ? { vndGeminiComputerUse: llmVndGeminiComputerUse } : {}),
    ...(llmVndGeminiGoogleSearch ? { vndGeminiGoogleSearch: llmVndGeminiGoogleSearch } : {}),
    ...(llmVndGeminiImageSize ? { vndGeminiImageSize: llmVndGeminiImageSize } : {}),
    ...(llmVndGeminiMediaResolution ? { vndGeminiMediaResolution: llmVndGeminiMediaResolution } : {}),
    ...(llmVndGeminiThinkingBudget !== undefined ? { vndGeminiThinkingBudget: llmVndGeminiThinkingBudget } : {}),
    ...(llmVndGeminiUrlContext === 'auto' ? { vndGeminiUrlContext: llmVndGeminiUrlContext } : {}),

    // Moonshot
    // ...(llmVndMoonshotWebSearch === 'auto' ? { vndMoonshotWebSearch: 'auto' } : {}),

    // OpenAI
    ...(llmVndOaiPersistent ? { vndOaiPersistent: llmVndOaiPersistent } : {}),
    ...(llmVndOaiReasoningMode ? { vndOaiReasoningMode: llmVndOaiReasoningMode } : {}),
    ...(llmVndOaiServiceTier ? { vndOaiServiceTier: llmVndOaiServiceTier } : {}),
    ...(llmVndOaiResponsesAPI ? { vndOaiResponsesAPI: true } : {}),
    ...(llmVndOaiRestoreMarkdown ? { vndOaiRestoreMarkdown: llmVndOaiRestoreMarkdown } : {}),
    ...(llmVndOaiVerbosity ? { vndOaiVerbosity: llmVndOaiVerbosity } : {}),
    ...(llmVndOaiWebSearchContext ? { vndOaiWebSearchContext: llmVndOaiWebSearchContext } : {}),
    ...(llmVndOaiImageGeneration ? { vndOaiImageGeneration: llmVndOaiImageGeneration } : {}), // legacy values are migrated by getAllModelParameterValues
    ...(llmVndOaiCodeInterpreter === 'auto' ? { vndOaiCodeInterpreter: llmVndOaiCodeInterpreter } : {}),

    // OpenRouter - server tools, or the legacy plugin on endpoints without tool support
    ...ortWebToolsToAixModel(llmInterfaces, llmVndOrtWebSearch, llmVndOrtWebFetch, llmVndOrtWebToolsAdvanced),

    // Perplexity
    ...(llmVndPerplexityDateFilter ? { vndPerplexityDateFilter: llmVndPerplexityDateFilter } : {}),
    ...(llmVndPerplexitySearchMode ? { vndPerplexitySearchMode: llmVndPerplexitySearchMode } : {}),

    // xAI
    ...(llmVndXaiCodeExecution === 'auto' ? { vndXaiCodeExecution: llmVndXaiCodeExecution } : {}),
    ...(llmVndXaiSearchInterval ? { vndXaiSearchInterval: llmVndXaiSearchInterval } : {}),
    ...(llmVndXaiWebSearch === 'auto' ? { vndXaiWebSearch: llmVndXaiWebSearch } : {}),
    ...(llmVndXaiXSearch === 'auto' ? { vndXaiXSearch: llmVndXaiXSearch } : {}),
    ...(llmVndXaiXSearchHandles ? { vndXaiXSearchHandles: llmVndXaiXSearchHandles } : {}),
  });
}

export function aixDecorateModelFromGlobals(model: AixAPI_Model, decorations: {
  // [Anthropic Container] Container ID from a prior turn (caller is responsible for expiry checks)
  vndAntContainerId?: string;
  // [OpenAI Responses Container] Code-interpreter container from a prior turn (caller is responsible for expiry checks)
  vndOaiContainerId?: string;
  // [OpenAI Persistent Reasoning] The history's first reasoning deadline: applied only to a persistent request
  vndOaiPersistentDeadlineItem?: AixAPI_Model['vndOaiPersistentDeadlineItem'];
  // [Anthropic File Inlining] Global user policy; 'off' means don't decorate (caller can pass it raw)
  vndAntTransformInlineFiles?: AIVndAntInlineFilesPolicy;
  // [Gemini Interactions] Session/sandbox env ID from a prior turn (no expiry gate on the wire today)
  vndGeminiEnvironmentId?: string;
}): void {

  // [Anthropic Container] Inject session state from a prior turn
  if (decorations.vndAntContainerId)
    model.vndAntContainerId = decorations.vndAntContainerId;

  // [OpenAI Responses Container] Inject session container from a prior turn (ignored by non-Responses adapters)
  if (decorations.vndOaiContainerId)
    model.vndOaiContainerId = decorations.vndOaiContainerId;

  // [OpenAI Persistent Reasoning] The mode's marker goes back only while the request is in the mode: any other request
  // must omit it (with it the API demands persistent reasoning again, on every model)
  if (decorations.vndOaiPersistentDeadlineItem && model.vndOaiPersistent)
    model.vndOaiPersistentDeadlineItem = decorations.vndOaiPersistentDeadlineItem;

  // [Anthropic File Inlining] Apply only when not 'off' - the wire enum doesn't include 'off'
  if (decorations.vndAntTransformInlineFiles && decorations.vndAntTransformInlineFiles !== 'off')
    model.vndAntTransformInlineFiles = decorations.vndAntTransformInlineFiles;

  // [Gemini Interactions] Inject session/sandbox env from a prior turn
  if (decorations.vndGeminiEnvironmentId)
    model.vndGeminiEnvironmentId = decorations.vndGeminiEnvironmentId;

}


interface AixClientOptions {
  abortSignal: AbortSignal | 'NON_ABORTABLE'; // 'NON_ABORTABLE' is a special case for non-abortable operations
  throttleParallelThreads?: number; // streaming updates: 0 sends every one, 1 or more paces them (updatePacer) - a caller that draws them takes this from aixThrottleUnits(). When paced, the update callback must apply its change before its first await: a paced update is not waited for, and the final one would overtake it
  llmResponseHint?: 'short'; // the caller expects a short reply (a title, a prompt): the text facade lowers a larger output budget

  // [Reattach] Internal hook - set by `aixReattachContent_DMessage_orThrow`. When present, seeds the LL
  // with this generator; the upstreamHandle on it triggers the LL reattach branch (Gemini Deep Research GET-poll).
  reattachGenerator?: Readonly<DMessageGenerator> & Required<Pick<DMessageGenerator, 'upstreamHandle'>>;

  // LLM parameter configuration layers: full replacement of user params and/or overrides of a set of individual params
  llmUserParametersReplacement?: DModelParameterValues; // can replace the 'global' llm user configuration with an alternate config (e.g. persona, or per-chat)
  llmParamsWrite?: Omit<DModelParameterValues, 'llmRef'>; // overrides (sets/replaces) individual LLM parameters

  // -- Session State - extract? --
  // Cross-turn sandbox/container handles. Caller may pre-populate; resolver walks chat history to fill any unset slot.
  antContainerId?: string;            // [Anthropic Container] Container ID from a prior turn (caller checks expiry before setting)
  oaiContainerId?: string;            // [OpenAI Responses Container] Code-interpreter container from a prior turn (caller checks expiry before setting)
  oaiContainerShare?: AIVndOaiBeamSandboxPolicy; // [OpenAI Responses Container] parallel callers (Beam): which requests reuse the history's container; omitted = 'all'
  oaiPersistentDeadlineItem?: AixAPI_Model['vndOaiPersistentDeadlineItem']; // [OpenAI Persistent Reasoning] the history's first reasoning deadline (filled from the history)
  gemEnvironmentId?: string;                  // [Gemini Interactions] Session/sandbox env id from a prior turn (today: Antigravity; no expiry on the wire; best-effort - no auto-fallback if upstream rejects)

  // Client-side tools (e.g., persona memory update)
  tools?: AixTools_ToolDefinition[];
  toolsPolicy?: AixTools_ToolsPolicy;
}


/**
 * Walks chat history newest-first for the most recent `upstreamContainer` matching `uct`. Stops at
 * the first match - older candidates would be at least as expired. Returns null if not found or
 * if the candidate expires within `expiryBufferMs` (default 15s; only gated when `expiresAt` is a
 * string - `null` is accepted unconditionally).
 *
 * NOTE: the returned handle points at a MUTATING upstream resource, not a snapshot. Re-running an
 * earlier turn rejoins the same container with whatever state intervening turns left behind.
 * NOTE: there is no automatic fallback if upstream rejects the returned handle - the request fails
 * and the error surfaces to the user. Recovery is on the next turn (which walks fresh history).
 */
type _UC = NonNullable<DMessageGenerator['upstreamContainer']>;

function _findRecentUpstreamContainer<Uct extends _UC['uct']>(history: Immutable<DMessage[]>, uct: Uct, expiryBufferMs = 15_000): Extract<_UC, { uct: Uct }> | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const uc = history[i].generator?.upstreamContainer;
    if (uc?.uct !== uct) continue;
    if (typeof uc.expiresAt === 'string' && Date.parse(uc.expiresAt) - Date.now() <= expiryBufferMs) {
      console.log(`[DEV] AIX: ${uc.uct} expired, not reusing.`);
      return null;
    }
    return uc as Extract<_UC, { uct: Uct }>;
  }
  return null;
}


/**
 * [OpenAI Responses Container] Containers reused by OpenAI requests running right now, with their request count. OpenAI runs one
 * request per container at a time: parallel requests on one container stall for minutes and can end in "Container is not
 * running" (#1211). Under the 'first' Beam policy, a request skips a container held here and starts in a fresh one.
 */
const _oaiContainersInUse = new Map<string, number>();

function _oaiContainerHold(containerId: string): void {
  _oaiContainersInUse.set(containerId, (_oaiContainersInUse.get(containerId) ?? 0) + 1);
}

function _oaiContainerRelease(containerId: string): void {
  const count = (_oaiContainersInUse.get(containerId) ?? 1) - 1;
  if (count > 0) _oaiContainersInUse.set(containerId, count);
  else _oaiContainersInUse.delete(containerId);
}


// --- L3 - Conversation-level generation (builds chat request, error wrapping) ---

/** L3 return: final DMessage-compatible object + terminal outcome. A failure, in the stream loop or outside it (a pre-LL error), is an issue part of the message: messageFailureText(lastDMessage.fragments) */
export type AixChatGenerateContent_FromConversation_Result = {
  lastDMessage: AixChatGenerateContent_DMessageGuts,
  outcome: AixChatGenerateTerminal_LL,
};

/**
 * Level 3 Generation from an LLM Id + Chat History.
 * Updates use Zustand-style immutable references: .fragments and .generator are new objects on each update.
 * Callers can pass the update directly to stores without deep cloning.
 */
export async function aixChatGenerateContent_DMessage_FromConversation(
  // chat-inputs -> Partial<DMessage> outputs
  llmId: DLLMId,
  chatSystemInstruction: null | Pick<Immutable<DMessage>, 'fragments' | 'metadata' | 'userFlags'>,
  chatHistoryWithoutSystemMessages: Immutable<DMessage[]>,
  // aix inputs
  aixContextName: AixAPI_Context_ChatGenerate['name'],
  aixContextRef: AixAPI_Context_ChatGenerate['ref'],
  // others
  clientOptions: AixClientOptions & {
    // [AI Content Policy] message IDs to exempt from the global send-time block policy applied below
    aiContentPolicyExcludeIds?: ReadonlySet<DMessageId>;
  },
  onStreamingUpdate: (update: AixChatGenerateContent_DMessageGuts, isDone: boolean) => MaybePromise<void>,
): Promise<AixChatGenerateContent_FromConversation_Result> {

  let lastDMessage: AixChatGenerateContent_DMessageGuts = {
    fragments: [],
    // NOTE: short-lived, immediately updated in the first callback. Note that we don't have the vendorId yet, otherwise we'd initialize this as 'aix' here
    generator: { mgt: 'named', name: llmId },
    pendingIncomplete: true,
  };

  // [OpenAI Responses Container] the container this request holds while it runs (see _oaiContainersInUse)
  let oaiContainerHeld: string | undefined;

  try {

    // Aix ChatGenerate Request
    const aixChatContentGenerateRequest: AixAPIChatGenerate_Request = {
      systemMessage: await aixCGR_SystemMessage_FromDMessageOrThrow(chatSystemInstruction),
      chatSequence: await aixCGR_ChatSequence_FromDMessagesOrThrow(
        // AI content policies on what is sent, user and AI messages alike; the system instruction is authored content, never pruned.
        // `aiContentPolicyExcludeIds` keeps a caller's messages (the inputs of a Beam merge) out of the policy.
        applyAIBlockPoliciesToMessages(chatHistoryWithoutSystemMessages, 'send', {
          dropEmptyMessages: true,
          excludeMessageIds: clientOptions.aiContentPolicyExcludeIds,
        }),
        _assistantImagesFor(findLLMOrThrow(llmId)),
      ),
      ...(clientOptions.tools?.length ? { tools: clientOptions.tools } : undefined),
      ...(clientOptions.toolsPolicy ? { toolsPolicy: clientOptions.toolsPolicy } : undefined),
    };

    // Cross-turn upstream-container resolution. Walks history newest-first, stops at the first
    // match per `uct`. Each vendor has different expiry semantics - see `findRecentUpstreamContainer`.
    //  - Anthropic: server returns `expiresAt` ISO string; 15s buffer before reuse.
    //  - Gemini Interactions: 7d retention from last-active (per docs); parser stamps `expiresAt: now + 7d` on every turn that touches the env, so the same 15s buffer works.
    if (!clientOptions.antContainerId) {
      const uc = _findRecentUpstreamContainer(chatHistoryWithoutSystemMessages, 'vnd.ant.container');
      if (uc) clientOptions = { ...clientOptions, antContainerId: uc.containerId };
    }

    if (!clientOptions.oaiContainerId) {
      // OpenAI Responses: expiresAt is stamped now+20min by the parser; the 15s buffer falls back to auto-create when stale.
      // Parallel callers (Beam) pass their sharing policy: under 'first', a request skips a container another one holds.
      const oaiContainerShare = clientOptions.oaiContainerShare ?? 'all';
      const uc = oaiContainerShare === 'none' ? null : _findRecentUpstreamContainer(chatHistoryWithoutSystemMessages, 'vnd.oai.container');
      if (uc && !(oaiContainerShare === 'first' && _oaiContainersInUse.has(uc.containerId)))
        clientOptions = { ...clientOptions, oaiContainerId: uc.containerId };
    }
    // An OpenAI request holds its container until it ends, whether found above or passed in. Checked and held in one
    // synchronous step: parallel requests interleave at every later await (L2), so a later hold would let all of them pass.
    // Only OpenAI's API runs in the container: other targets get it but ignore it, so they don't hold it.
    if (clientOptions.oaiContainerId && findLLMOrThrow(llmId).vId === 'openai')
      _oaiContainerHold(oaiContainerHeld = clientOptions.oaiContainerId);

    if (!clientOptions.gemEnvironmentId) {
      const uc = _findRecentUpstreamContainer(chatHistoryWithoutSystemMessages, 'vnd.gem.interactions');
      if (uc) clientOptions = { ...clientOptions, gemEnvironmentId: uc.envId };
    }

    // [OpenAI Persistent Reasoning] The deadline of the oldest reply that has one: the API needs the conversation's first
    // (reason 'activated') on every persistent request, and no later one. No fallback when it is missing or not the
    // first: the request goes out and the API's refusal reaches the user.
    if (!clientOptions.oaiPersistentDeadlineItem) {
      const mode = chatHistoryWithoutSystemMessages.find(m => m.generator?.upstreamMode?.umt === 'vnd.oai.persistent')?.generator?.upstreamMode;
      if (mode) clientOptions = { ...clientOptions, oaiPersistentDeadlineItem: { ...mode.deadlineItem } };
    }

    const { outcome, ...resultDMessage } = await aixChatGenerateContent_DMessage_orThrow(
      llmId,
      aixChatContentGenerateRequest,
      aixCreateChatGenerateContext(aixContextName, aixContextRef),
      true,
      clientOptions,
      async (update: AixChatGenerateContent_DMessageGuts, isDone: boolean) => {
        await onStreamingUpdate(lastDMessage = update, isDone);
      },
    );

    return { outcome, lastDMessage: resultDMessage };

  } catch (error: any) {

    // pre-LL error (e.g. LLM not found, service misconfigured, content assembly error, the Direct Connection bundle not
    // loading), or a throw after the LL ran: its post-processing, the caller's own final update
    console.warn('[DEV] aixChatGenerateContent error:', { error });
    const errorMessage = error.message || (typeof error === 'string' ? error : 'Chat stopped.');
    const { generator } = lastDMessage;
    // a generation that had ended keeps its verdict: the record is a notice after it; else the record fails it
    const ended = generator.endedAt !== undefined;
    const issue = error instanceof AixIssueThrow ? error.issue
      : aixIssue(ended || lastDMessage.fragments.length ? 'aix-unknown' : 'aix-prepare', ended ? 'notice' : 'failed', { detail: errorMessage });
    lastDMessage = {
      fragments: [...lastDMessage.fragments, createAixIssueContentFragment(issue)],
      generator: ended ? generator : { ...generator, tokenStopReason: 'issue', endedAt: Date.now() },
      pendingIncomplete: false,
    };
    const outcome = messageTerminalOutcome(lastDMessage);

    // final update
    // emitted because we modify the contents above, and the logic may use the callback rather than the final return value's message;
    // guarded: the throw may have come from this same callback
    try {
      await onStreamingUpdate(lastDMessage /* last we heard + the record */, true);
    } catch (callbackError) {
      console.error('[DEV] aixChatGenerateContent: final update failed:', { callbackError });
    }

    return { outcome, lastDMessage };

  } finally {

    if (oaiContainerHeld)
      _oaiContainerRelease(oaiContainerHeld);

  }
}


// --- L2-Simple - Text-only facade (resolves LLM, calls LL, returns string) ---

/**
 * Output budget of a call whose caller says the reply is short (`llmResponseHint`). The model's response-token
 * setting is sized for chat (128K on most current models), and OpenRouter rejects a request whose budget the account
 * balance cannot cover. The budget includes reasoning: some models think for over 6K tokens on a title.
 */
const _SHORT_RESPONSE_MAX_TOKENS = 8192;

/**
 * L2-S - Accumulator for the simple text-only API
 */
interface _AixChatGenerateText_Simple {
  text: string | null;
  generator: DMessageGenerator;
  isDone: boolean;
}

/**
 * L2-S - Simpler facade to text-only inputs and text-only outputs - and nothing else. Old-school V1-like API.
 *
 * NOTE: this is a simplified version of the `aixChatGenerateContent_DMessage` function, with text-only inputs and outputs.
 * NOTE: there's the chance we could abstract and consolidate the two functions, because they are very similar in
 * NOTE: structure, just the inputs/outputs (and verifiers and transformations) are different.
 *
 * Contract - expects ONLY text/text in/out (e.g. no Tools, no upstream Error messages, no Empty messages):
 * - User aborts are thrown as AbortError
 * - Other issues are thrown as Error
 * - Aix issues (network, model, etc.) that failed the generation (`aix.issue` parts, read with fragmentFailureText) are re-thrown as AixIssueThrow, carrying the failed record
 *
 * @throws AbortError if the user aborts the operation
 * @throws Error if there are issues with the LLM Output, the Upstream AI service, the Aix API
 */
export async function aixChatGenerateText_Simple(
  // [V1-like text-only API] text inputs -> string output
  llmId: DLLMId,
  systemInstruction: null | string,
  aixTextMessages: AixChatGenerate_TextMessages | string, // if string, it's a single user message - maximum simplicity
  // aix inputs
  aixContextName: AixAPI_Context_ChatGenerate['name'],
  aixContextRef: AixAPI_Context_ChatGenerate['ref'],
  // optional options
  clientOptions?: Partial<AixClientOptions>, // this makes the abortController optional
  // optional callback - if provided, streaming is activated
  onTextStreamUpdate?: (text: string, isDone: boolean, generator: DMessageGenerator) => MaybePromise<void>,
): Promise<string> {

  // Aix Access
  const llm = findLLMOrThrow(llmId);
  const { transportAccess: aixAccess, vendor: llmVendor, serviceSettings: llmServiceSettings } = findServiceAccessOrThrow<object, AixAPI_Access>(llm.sId);

  // Aix Model
  const llmParameters = _aixResolveLLMParametersForClient(llm, clientOptions);
  const aixModel = aixCreateModelFromLLMParameters(llmParameters, llm.interfaces, llmId);
  if (clientOptions?.llmResponseHint === 'short' && (aixModel.maxTokens ?? 0) > _SHORT_RESPONSE_MAX_TOKENS)
    aixModel.maxTokens = _SHORT_RESPONSE_MAX_TOKENS; // lowers a set budget, never raises one; unset stays the vendor's default

  // Aix ChatGenerate Request
  const aixChatGenerate = aixCGR_FromSimpleText(
    systemInstruction,
    typeof aixTextMessages === 'string' ? [{ role: 'user', text: aixTextMessages }] : aixTextMessages,
  );

  // Aix Context
  const aixContext = aixCreateChatGenerateContext(aixContextName, aixContextRef);

  // Caller streaming preference - implicit: stream if a callback is provided
  const callerStreaming = !!onTextStreamUpdate;


  // Client-side late stage model HotFixes
  const { hotfixNoStream } = await clientHotFixGenerateRequest_ApplyAll(llm.interfaces, aixChatGenerate, aixModel.id);
  const wireStreaming = !hotfixNoStream && !aixModel.forceNoStream ? callerStreaming : false;


  // Variable to store the final text
  const state: _AixChatGenerateText_Simple = {
    text: null,
    generator: createGeneratorAIX_AutoLabel(llm.vId, llm.id),
    isDone: false,
  };

  // NO streaming initial notification - only notified past the first real characters
  // await onTextStreamUpdate?.(dText.text, false);

  // apply any vendor-specific rate limit
  await llmVendor.rateLimitChatGenerate?.(llm, llmServiceSettings);


  // Abort: if no signal is provided, we will create a dummy signal
  const abortSignal = (clientOptions?.abortSignal && clientOptions.abortSignal !== 'NON_ABORTABLE') ? clientOptions?.abortSignal
    : new AbortController().signal; // since this is a 'simple' low-stakes API, we can 'ignore' the abort signal and not enforce it with the caller


  // Aix LL Chat Generation - does not throw, but may return an error in the final text
  const { cgMetricsLg, outcome, ...llFinal } = await _aixChatGenerateContent_LL(
    aixAccess,
    aixModel,
    aixChatGenerate,
    aixContext,
    wireStreaming,
    state.generator,
    abortSignal,
    clientOptions?.throttleParallelThreads ?? 0,
    !onTextStreamUpdate ? undefined : async (ll: AixChatGenerateContent_LL, _isDone: boolean /* we want to issue this, in case the next action is an exception */) => {
      _llToL2Simple(ll, state);
      if (onTextStreamUpdate && state.text !== null)
        await onTextStreamUpdate(state.text, false, state.generator);
    },
  );

  // Mark as complete
  state.isDone = true;

  // LLM Cost computation & Aggregations
  _llToL2Simple(llFinal, state);
  const metrics = _finalizeLlmMetricsWithCosts(cgMetricsLg, llm, llmParameters, `aix_chatgenerate_text-${aixContextName}`);
  if (metrics) state.generator = { ...state.generator, metrics };


  // re-throw the user-initiated abort, as the former function catches it
  if (abortSignal.aborted)
    throw new DOMException('Stopped.', 'AbortError');

  // throw if there was no text generated
  if (state.text === null)
    throw new Error('AIX: Empty text response.');

  // throw if an issue failed the generation; an issue it survived is not a failure
  const errorMessage = llFinal.fragments
    .map(fragmentFailureText)
    .filter(text => text !== null).join('\n');
  const failedPart = llFinal.fragments.find(f => f.part.pt === 'aix.issue' && aixIssueFails(f.part.issue))?.part;
  if (errorMessage)
    throw failedPart?.pt === 'aix.issue' ? new AixIssueThrow('AIX: Error in response: ' + errorMessage, failedPart.issue) : new Error('AIX: Error in response: ' + errorMessage);

  // throw if the outcome is failed
  if (outcome === 'failed')
    throw new Error('AIX: Generation failed.');

  // NOTE: a 'truncated' outcome returns the cut text as if complete - the callers (titles, briefings, follow-ups, summaries) cannot tell.
  // Options, for a later iteration (every one changes the callers' contract):
  //  1. throw a typed AixTruncatedError carrying the partial text - loud like 'failed', callers that want the partial text catch it
  //  2. return { text, outcome } - every caller decides, every signature changes
  //  3. keep returning the text and let callers read state.generator.tokenStopReason from the streaming callback (only the streaming ones can)

  // final update
  await onTextStreamUpdate?.(state.text, true, state.generator);

  return state.text;
}

/**
 * Down-casts the LL to plain text, and updates the destination object.
 * - text -> text
 * - error, and an issue that failed the generation -> inline error text: DO NOT THROW HERE. An issue it survived (a lost
 *   image, a failed hosted tool) is not the model's text: a title or summary leaves it out
 * - tool -> throw: inside the LL the reassembler logs a throw of the update callback; after the LL it reaches the caller
 */
export function _llToL2Simple({ fragments, generator }: AixChatGenerateContent_LL, dest: _AixChatGenerateText_Simple) { // exported for its test
  // transfer generator by reference - already structurally shared
  dest.generator = generator;

  // ll.fragments[] -> dest.text (with error handling)
  // NOTE: similar to messageFragmentsReduceText, but with a more adapted behavior and throwing
  if (!fragments.length) return; // keep dest.text as null until first content arrives
  dest.text = '';
  for (const fragment of fragments) {
    const pt = fragment.part.pt;
    switch (pt) {
      case 'text':
        dest.text += fragment.part.text;
        break;
      case 'error':
        dest.text += (dest.text ? '\n' : '') + fragment.part.error;
        break;
      case 'aix.issue': {
        // only what failed the generation (shown while streaming, then thrown): a caller's result holds what the model wrote
        const failureText = fragmentFailureText(fragment);
        if (failureText !== null)
          dest.text += (dest.text ? '\n' : '') + failureText;
        break;
      }
      case 'tool_invocation':
        throw new Error(`AIX: Unexpected tool invocation ${fragment.part.invocation?.type === 'function_call' ? fragment.part.invocation.name : fragment.part.id} in the Text response.`);
      case 'annotations': // citations - ignored
      case 'ma': // model annotations (thinking tokens) - ignored
      case 'ph': // placeholder - ignored
      case 'reference': // impossible
      case 'image_ref': // impossible
      case 'hosted_resource': // impossible - download-only artifact
      case 'tool_response': // impossible - stopped at the invocation already
      case '_pt_sentinel': // impossible
        break;
      default:
        // noinspection JSUnusedLocalSymbols
        const _exhaustiveCheck: never = pt;
    }
  }
}


// --- L2 - DMessage generation (resolves LLM, calls LL, finalizes costs, returns DMessageGuts + outcome) ---

/**
 * L2 Accumulator for ChatGenerate DMessage output data, as it is being streamed.
 * Uses Zustand-style immutable references: .fragments and .generator are replaced (not mutated) on each update.
 */
export interface AixChatGenerateContent_DMessageGuts extends Pick<DMessage, 'fragments' | 'generator' | 'pendingIncomplete'> {
  fragments: (DMessageContentFragment | DMessageVoidFragment /* no AttachmentFragments */)[];
  // Since 'aixChatGenerateContent_DMessage_FromConversation' starts from named (before replacement from LL), we can't Extract
  generator: DMessageGenerator; // Extract<DMessageGenerator, { mgt: 'aix' }>;
  pendingIncomplete: boolean;
}

/** L2 return type: DMessage-compatible guts + LL outcome (kept separate to prevent leaking into stores) */
type _AixChatGenerateContent_DMessageGuts_WithOutcome = AixChatGenerateContent_DMessageGuts & {
  outcome: AixChatGenerateTerminal_LL;
};

/**
 * Level 2 - Generates chat content using a specified LLM and ChatGenerateRequest (incl. Tools) and returns a DMessage-compatible object.
 *
 * Contract:
 * - empty fragments means no content yet, and no error
 * - pendingIncomplete is true until the final update & final object (or unless this throws)
 * - failures become `aix.issue` parts (read with fragmentFailureText / messageFailureText): dialect-sent, dispatch-excepts, client-read issues
 * @throws Error if the LLM is not found or other misconfigurations, but handles most other errors internally.
 *
 * Features:
 * - Throttling if requested (the streaming updates take turns with those of the other generations, see updatePacer)
 * - computes the costs and metrics for the chat generation
 * - vendor-specific rate limit
 * - 'pendingIncomplete' logic
 * - 'o1-preview' hotfix for OpenAI models
 *
 * @param llmId - ID of the Language Model to use
 * @param aixChatGenerate - Multi-modal chat generation request specifics, including Tools and high-level metadata
 * @param aixContext - Information about how this chat generation is being used
 * @param aixStreaming - Caller's wire-streaming preference. Subject to override by model/hotfix constraints, or dispatch constraints
 * @param clientOptions - Client options for the operation
 * @param onStreamingUpdate - Optional callback for streaming updates. Paced when clientOptions.throttleParallelThreads is set: see its rule
 *
 * @returns Promise<AixChatGenerateContent_DMessageGuts> - The final DMessage-compatible object
 */
export async function aixChatGenerateContent_DMessage_orThrow<TServiceSettings extends object = {}, TAccess extends AixAPI_Access = AixAPI_Access>(
  // llm Id input -> access & model
  llmId: DLLMId,
  // aix inputs
  aixChatGenerate: AixAPIChatGenerate_Request,
  aixContext: AixAPI_Context_ChatGenerate,
  aixStreaming: boolean,
  // others
  clientOptions: AixClientOptions,
  onStreamingUpdate?: (update: AixChatGenerateContent_DMessageGuts, isDone: boolean) => MaybePromise<void>,
): Promise<_AixChatGenerateContent_DMessageGuts_WithOutcome> {

  // Aix Access
  const llm = findLLMOrThrow(llmId);
  const { transportAccess: aixAccess, vendor: llmVendor, serviceSettings: llmServiceSettings } = findServiceAccessOrThrow<TServiceSettings, TAccess>(llm.sId);

  // Aix Model
  const llmParameters = _aixResolveLLMParametersForClient(llm, clientOptions);
  const aixModel = aixCreateModelFromLLMParameters(llmParameters, llm.interfaces, llmId);
  aixDecorateModelFromGlobals(aixModel, {
    vndAntContainerId: clientOptions?.antContainerId,
    vndOaiContainerId: clientOptions?.oaiContainerId,
    vndOaiPersistentDeadlineItem: clientOptions?.oaiPersistentDeadlineItem,
    vndAntTransformInlineFiles: aixAccess.dialect === 'anthropic' ? getVndAntInlineFiles() : undefined,
    vndGeminiEnvironmentId: clientOptions?.gemEnvironmentId,
  });

  // Client-side late stage model HotFixes - collapse the caller's requested streaming preference into the effective wire-streaming decision after constraints (hotfix gate, model.forceNoStream)
  const { hotfixNoStream } = await clientHotFixGenerateRequest_ApplyAll(llm.interfaces, aixChatGenerate, aixModel.id);
  const wireStreaming = !hotfixNoStream && !aixModel.forceNoStream ? aixStreaming : false;

  // Legacy Note: awaited OpenAI moderation check was removed (was only on this codepath)

  // Aix LL Chat Generation
  const dMessage: AixChatGenerateContent_DMessageGuts = {
    fragments: [],
    generator: clientOptions.reattachGenerator ?? createGeneratorAIX_AutoLabel(llm.vId, llm.id), // using llm.id (not aixModel.id/ref) so we can re-select them in the UI (Beam)
    pendingIncomplete: true,
  };

  // streaming initial notification, for UI updates
  await onStreamingUpdate?.(dMessage, false);

  // apply any vendor-specific rate limit
  await llmVendor.rateLimitChatGenerate?.(llm, llmServiceSettings);

  // Abort: if the operation is non-abortable, we can't use the AbortSignal
  if (clientOptions.abortSignal === 'NON_ABORTABLE') {
    // [DEV] UGLY: here we have non-abortable operations -- we silence the warning, but something may be done in the future
    // console.log('[DEV] Aix non-abortable operation:', { aixContext, llmId });
    clientOptions.abortSignal = new AbortController().signal;
  }

  // Aix LL Chat Generation
  const { cgMetricsLg, outcome, ...llFinal } = await _aixChatGenerateContent_LL(
    aixAccess,
    aixModel,
    aixChatGenerate,
    aixContext,
    wireStreaming,
    dMessage.generator,
    clientOptions.abortSignal,
    clientOptions.throttleParallelThreads ?? 0,
    async (ll: AixChatGenerateContent_LL, isDone: boolean) => {
      if (isDone) return; // optimization, as there aren't branches between here and the final update below
      if (onStreamingUpdate) {
        _llToDMessageGuts(ll, dMessage);
        await onStreamingUpdate(dMessage, false);
      }
    },
  );

  // Finalize DMessage
  _llToDMessageGuts(llFinal, dMessage);
  const metrics = _finalizeLlmMetricsWithCosts(cgMetricsLg, llm, llmParameters, `aix_chatgenerate_content-${aixContext.name}`);
  if (metrics) dMessage.generator = { ...dMessage.generator, metrics };

  // [#1114] resolve Vertex AI redirect links before the final update, for every caller and outcome. After a Stop only links known
  // to the session are rewritten, the rest stay for the chip. While links fail, completion waits up to a minute (#1270), showing
  // a placeholder that the final update drops
  if (getVndGeminiVertexLinks() === 'resolve') {
    const { rewritten } = await vertexLinksResolveFragments(dMessage.fragments, clientOptions.abortSignal,
      onStreamingUpdate && (placeholder => onStreamingUpdate({ ...dMessage, fragments: [...dMessage.fragments, placeholder] }, false)));
    if (rewritten.length) dMessage.fragments = dMessage.fragments.map(fragment => rewritten.find(({ fId }) => fId === fragment.fId) ?? fragment);
  }

  // final update: complete only now, the link pass above still counts as generation
  dMessage.pendingIncomplete = false;
  await onStreamingUpdate?.(dMessage, true);

  // return DMessageGuts spread + outcome
  return { ...dMessage, outcome };
}


/**
 * The reassembler's signal, routed to the caller. Content goes through the pacer. What comes before it (the model name
 * as reported, the resume handle, early metrics) goes directly, and only when it changed the generator: through the
 * pacer it would take the stream's turn, and the first content would wait for an interval behind it.
 */
export function _llRouteUpdates( // exported for its test
  callerGenerator: AixChatGenerateContent_LL['generator'], // what the caller has already
  sendDirect: (accumulator: AixChatGenerateContent_LL) => MaybePromise<void>,
  sendPaced: (accumulator: AixChatGenerateContent_LL) => MaybePromise<void>,
): (accumulator: AixChatGenerateContent_LL, contentStarted: boolean) => MaybePromise<void> {
  let sentGenerator = callerGenerator;
  return (accumulator, contentStarted) => {
    // once started, route through the pacer
    if (contentStarted) return sendPaced(accumulator);
    if (accumulator.generator === sentGenerator) return; // nothing new for the caller: a heartbeat, a debug particle
    // before starting, route directly (resume handle, model name, early metrics, etc.)
    sentGenerator = accumulator.generator;
    return sendDirect(accumulator);
  };
}

function _llToDMessageGuts({ fragments, generator }: AixChatGenerateContent_LL, dest: AixChatGenerateContent_DMessageGuts) {
  // transfer fragments by reference - safe because the accumulator replaces (never mutates) its arrays
  // cast: the LL values are deeply immutable, DMessage uses mutable arrays - the boundary is here, and past it the types
  // no longer stop a caller from writing into what the accumulator still holds
  dest.fragments = fragments as (DMessageContentFragment | DMessageVoidFragment)[];

  // transfer generator by reference - already structurally shared by the reassembler
  dest.generator = generator;
}

/** `llmParameters`: the values this request was built from - a persona, a chat or a call can replace the model's own, and cost follows what was sent. */
function _finalizeLlmMetricsWithCosts(cgMetricsLg: undefined | DMetricsChatGenerate_Lg, llm: DLLM, llmParameters: DModelParameterValues, debugCostSource: string): undefined | DMetricsChatGenerate_Md {
  // Compute the Md metrics from Lg
  let metricsMd = cgMetricsLg ? metricsChatGenerateLgToMd(cgMetricsLg) : undefined;

  // Compute costs
  const logLlmRefId = llmParameters.llmRef || llm.id;
  const { pricing: adjChatPricing, multiplier: $xPrice } = llmChatPricing_multipliedFromParams(llm, llmParameters, cgMetricsLg?.$xPrice); // the served tier (when echoed) wins over the requested one
  const costs = metricsComputeChatGenerateCostsMd(metricsMd, adjChatPricing, logLlmRefId);
  if (!costs) {
    // FIXME: we shall warn that the costs are missing, as the only way to get pricing is through surfacing missing prices
    return metricsMd;
  }
  metricsMd = { ...metricsMd /* TIn, TOut, ... */, ...costs /* $c, ... $code */ };

  // [#1297] a multiplied estimate names its multiplier, also when no vendor echo carries one (Anthropic echoes 'fast' without the per-model rate)
  if (costs.$c !== undefined && $xPrice !== 1)
    metricsMd.$xPrice = $xPrice;

  // Run aggregations
  const m = metricsMd;
  const inputTokens = (m?.TIn || 0) + (m?.TCacheRead || 0) + (m?.TCacheWrite || 0);
  const outputTokens = (m?.TOut || 0) /* + (m?.TOutR || 0) THIS IS A BREAKDOWN, IT'S ALREADY IN */;
  metricsStoreAddChatGenerate(costs, inputTokens, outputTokens, llm.sId || null, debugCostSource);

  // Merge costs into a new generator
  return metricsMd;
}


// --- L2 - Content Generation reattachment as DMessage ---

/**
 * Reattach mode selects how to reconstruct an in-progress upstream run:
 *  - 'replay'   - canonical: SSE replays the event sequence from the start. Live deltas reach
 *                 the UI as the run progresses (or as past content is replayed).
 *  - 'snapshot' - one-shot JSON GET returns the resource as-is right now. Used to recover when
 *                 the SSE endpoint is broken upstream but the resource itself is still readable.
 *
 * Names describe what you get, not how. See `kb/modules/LLM-gemini-interactions.md` for failure modes.
 */
export type AixReattachMode = 'replay' | 'snapshot';

/**
 * Reattach facade: wraps `aixChatGenerateContent_DMessage_orThrow` for the reattach-to-upstream flow.
 * - Validates the generator carries an `upstreamHandle`
 * - Stubs the unused chat-generate request, and
 * - Seeds the base function so the LL's reattach branch fires.
 *
 * The reassembler replaces content on reattach (Gemini Interactions snapshots are cumulative, so this rebuilds from scratch).
 */
export async function aixReattachContent_DMessage_orThrow(
  llmId: DLLMId,
  reattachGenerator: Readonly<DMessageGenerator>,
  aixContext: AixAPI_Context_ChatGenerate,
  mode: AixReattachMode,
  clientOptions: Pick<AixClientOptions, 'abortSignal' | 'throttleParallelThreads'>,
  onStreamingUpdate?: (update: AixChatGenerateContent_DMessageGuts, isDone: boolean) => MaybePromise<void>,
): Promise<_AixChatGenerateContent_DMessageGuts_WithOutcome> {

  if (!reattachGenerator.upstreamHandle)
    throw new Error('aixReattachContent: generator must have an upstreamHandle');

  // Stub chat-generate request - unused on reattach (server GET-polls by the handle on reattachGenerator)
  const stubChatGenerate: AixAPIChatGenerate_Request = { systemMessage: null, chatSequence: [] };

  return aixChatGenerateContent_DMessage_orThrow(
    llmId,
    stubChatGenerate,
    aixContext,
    mode === 'replay', // wire-level: SSE demuxer (replay) vs one-shot JSON body (snapshot)
    { ...clientOptions, reattachGenerator: reattachGenerator as any /* guaranteed by the check */ },
    onStreamingUpdate,
  );
}


// --- L2 - Delete upstream handle (symmetric to reattach) ---

/**
 * Delete facade: DELETE the upstream-stored run identified by its handle.
 * Symmetric to `aixReattachContent_DMessage_orThrow` but terminal - after this, the handle is gone upstream.
 *
 * Does NOT mutate any DMessage - the caller decides how to react (typically clear the handle on ok).
 * Shape mirrors reattach: resolve access from the llmId, then call the procedure (tRPC or CSF).
 */
export async function aixDeleteUpstreamContent_orThrow(
  llmId: DLLMId,
  upstreamHandle: Readonly<DMessageGenerator['upstreamHandle']>,
  abortSignal?: AbortSignal,
) {
  if (!upstreamHandle) throw new Error('aixDeleteUpstreamContent: missing upstreamHandle');

  // short-circuit if already expired upstream - no network call, caller can clear locally.
  // if (expiresAt != null && Date.now() > expiresAt)
  //   return { ok: true, message: 'Already expired upstream' };

  // resolve the vendor access from the LLM
  const llm = findLLMOrThrow(llmId);
  const { transportAccess: aixAccess } = findServiceAccessOrThrow<object, AixAPI_Access>(llm.sId);

  // AIX [CSF] Direct delete when the vendor supports it
  if (aixAccess.clientSideFetch) {
    const { clientSideDeleteUpstream } = await _loadCsfModuleOrThrow();
    return await clientSideDeleteUpstream(aixAccess, upstreamHandle, abortSignal ?? new AbortController().signal);
  }
  // ... otherwise, tRPC delete
  return await apiAsync.aix.upstreamDeleteContent.mutate({ access: aixAccess, upstreamHandle: upstreamHandle }, { signal: abortSignal });
}


// --- LL Low-Level (Level 1) - Streaming loop with retry/reassembler ---

/**
 * Streaming accumulator for LL ChatGenerate - the live view during streaming.
 *
 * Structural sharing contract (Zustand-style), held by the types: the two values are deeply immutable
 * - .fragments and .generator are REPLACED with new references on each LL update, never mutated in place: an in-place
 *   write does not compile, in the reassembler that owns them or in a consumer
 * - Callers receive stable snapshots by reference - safe to forward to stores, do not mutate
 */
export interface AixChatGenerateContent_LL {
  readonly fragments: Immutable<(DMessageContentFragment | DMessageVoidFragment)[]>;
  readonly generator: Immutable<DMessageGenerator>;
}

/**
 * Finalized LL result - extends the streaming accumulator with fields only available after finalization.
 */
export interface AixChatGenerateContent_LL_Result extends AixChatGenerateContent_LL {
  outcome: AixChatGenerateTerminal_LL;
  // Lg metrics - kept separate from generator.metrics (Md) because Lg is richer and used for final summaries
  cgMetricsLg?: DMetricsChatGenerate_Lg;
}

/**
 * Terminal state of a single LL generation call - why it stopped. The stored message's terminal outcome, which the
 * reassembler derives from the final message (one outcome function, no parallel classification).
 * - 'completed': model responded and stopped cleanly - the only success
 * - 'truncated': model ran out of tokens - an error typed apart (warning, not danger); the partial output is kept, not usable
 * - 'failed':    error occurred (the `aix.issue` part that failed carries the detail)
 * - 'aborted':   user cancelled
 */
export type AixChatGenerateTerminal_LL = DMessageTerminalOutcome;

/** Boolean projection of the outcome: a clean completion and nothing else. */
export function aixOutcomeIsSuccess(outcome: AixChatGenerateTerminal_LL): boolean {
  return outcome === 'completed';
}


async function _aixChatGenerateContent_LL(...args: Parameters<typeof _aixChatGenerateContent_LL_unlocked>): Promise<AixChatGenerateContent_LL_Result> {
  // [mobile] hold the screen wake lock for the whole generation - a locked screen kills the stream; ref-counted across parallel generations (Beam)
  const wakeLockRelease = wakeLockHold(`aix:${args[3].name}` /* aixContext */);
  try {
    return await _aixChatGenerateContent_LL_unlocked(...args);
  } finally {
    wakeLockRelease();
  }
}


/**
 * LL (Level 1) - Client-side ChatGenerateContent, with optional streaming.
 *
 * Contract:
 * - empty fragments means no content yet, and no error
 * - wireStreaming hints the wire transport (SSE vs single response), but can be respected or not by the dispatch (e.g. SSE-only APIs ignore a `false` value)
 *   - onReassemblyUpdate is optional, you can ignore the updates and await the final result
 * - failures become `aix.issue` parts (read with fragmentFailureText / messageFailureText): dialect-sent, dispatch-excepts, client-read issues
 *   - DOES NOT THROW, but the final accumulator may contain an issue part that failed the generation
 * - empty fragments:
 *   - in the interim updates, means no content yet
 *   - in the final update, means there was no content received at all
 * - the output (accumulator) is always a complete object with all fragments
 *   - of the reasons, 'client-abort' and 'out-of-tokens' are the only ones that can be set without any fragments
 *
 * Inputs are all Aix_* objects:
 *
 * @param aixAccess abstracts the provider-specific configuration
 * @param aixModel selects and provides the model-specific configuration
 * @param aixChatGenerate the chat generation request specifics, which includes system instructions and various tools use:
 *    - tools include Function Declaration (for function calling), Gemini Code Execution, etc.
 *    - special parts include 'In Reference To' (a decorator of messages)
 *    - other special parts include the Anthropic Caching hints, on select message
 * @param aixContext specifies the scope of the caller, such as what's the high level objective of this call
 * @param wireStreaming the effective wire-level streaming decision (already collapsed from caller preference + model/hotfix constraints); drives tRPC `streaming` field and downstream dispatch body shape
 * @param initialGenerator generator initial value, which will be updated for every new piece of information received
 * @param abortSignal allows the caller to stop the operation
 * @param throttleParallelThreads paces the streaming updates to the caller: 0 for every one, 1 or more for a turn among the generations that stream (updatePacer)
 *
 * The output is an accumulator object with the fragments and generator.
 *
 * @param onGenerateContentUpdate updated with the same accumulator at every step, and at the end (with isDone=true)
 * @returns the final accumulator object
 * @throws Error if there are rare LL errors, or if [CSF] client-side fails to load
 *
 */
async function _aixChatGenerateContent_LL_unlocked(
  // aix inputs
  aixAccess: AixAPI_Access,
  aixModel: AixAPI_Model,
  aixChatGenerate: AixAPIChatGenerate_Request,
  aixContext: AixAPI_Context_ChatGenerate,
  wireStreaming: boolean,
  // others
  initialGenerator: DMessageGenerator,
  abortSignal: AbortSignal,
  throttleParallelThreads: number | undefined,
  // optional streaming callback: before the first content, fired only when the generator changes
  onGenerateContentUpdate?: (accumulator: AixChatGenerateContent_LL, isDone: boolean) => MaybePromise<void>,
): Promise<AixChatGenerateContent_LL_Result> {

  // Inspector support - can be requested by the client, but granted on the server side
  const inspectorEnabled = getAixInspectorEnabled();
  const inspectorTransport = !inspectorEnabled ? undefined : aixAccess.clientSideFetch ? 'csf' : 'trpc';
  const inspectorContext = !inspectorEnabled ? undefined : { contextName: aixContext.name, contextRef: aixContext.ref };

  // Inspector - override request body
  const requestBodyOverrideJson = inspectorEnabled && aixClientDebuggerGetRBO();
  const debugRequestBodyOverride = !requestBodyOverrideJson ? false : JSON.parse(requestBodyOverrideJson);

  // Inspector - force disable streaming (note: dispatches may still override this)
  if (getAixDebuggerNoStreaming()) wireStreaming = false;

  /**
   * FIXME: implement client selection of resumability - aixAccess option?
   * NOTE: for Gemini Deep Research, it's on by default, so both auto-reattach on network breaks (currently disabled)
   * and manual reattach (coming into this same function) both work.
   */
  // const requestResumability = !!aixModel.vndOaiResponsesAPI &&
  //   (['conversation', 'beam-scatter', 'beam-gather'] satisfies (AixAPI_Context_ChatGenerate['name'] | string)[]).includes(aixContext.name);

  const aixConnectionOptions: AixAPI_ConnectionOptions_ChatGenerate = {
    ...inspectorEnabled && { debugDispatchRequest: true, debugProfilePerformance: true },
    ...debugRequestBodyOverride && { debugRequestBodyOverride },
    // FIXME: disabled until clearly working
    // ...requestResumability && { enableResumability: true },
  } as const;


  // [CSF] Pre-load client-side executor if needed - type inference works here, no need to type
  let clientSideChatGenerate;
  let clientSideReattachUpstream;
  if (aixAccess.clientSideFetch) {
    const csf = await _loadCsfModuleOrThrow();
    clientSideChatGenerate = csf.clientSideChatGenerate;
    clientSideReattachUpstream = csf.clientSideReattachUpstream;
  }


  // Client-side particle transforms:
  // - CSF mode: server-side transforms tagged csfUnsafe are stripped; we add these to re-transform here via tRPC
  // - in tRPC mode the server-side transforms handle everything elegantly - but we still add failsafes in case the server has a transform issue
  const particleTransforms: ReassemblerParticleTransforms[] = [];
  if (aixAccess.dialect === 'anthropic' && aixModel.vndAntTransformInlineFiles /* && clientSideChatGenerate */)
    particleTransforms.push(createClientAnthropicFileInlineTransform(aixAccess, aixModel.vndAntTransformInlineFiles));


  // Particles Reassembler - owns the accumulator, reused across Client-side retries
  const reassembler = new ContentReassembler(
    initialGenerator,
    inspectorTransport,
    inspectorContext,
    particleTransforms,
    getLabsLosslessImages(),
    (audio) => {
      const audioUrl = URL.createObjectURL(audio.blob);
      void AudioPlayer.playUrl(audioUrl)
        .catch((error) => console.log('[AIX] Failed to play audio:', { error }))
        .finally(() => URL.revokeObjectURL(audioUrl));
    },
    (video) => {
      // EXPERIMENTAL (Gemini Omni): play generated video in an ephemeral overlay; the object URL is revoked on close - nothing is persisted.
      videoPlayObjectUrl(URL.createObjectURL(video.blob), video.label || 'AI Video');
    },
    abortSignal,
  );
  const accumulator_LL = reassembler.accumulator; // stable ref - readonly, same object throughout

  // the caller's update while the generation runs: every one but the last (isDone)
  const onPartialContentUpdate = !onGenerateContentUpdate ? undefined
    : (accumulator: typeof accumulator_LL) => onGenerateContentUpdate(accumulator, false);


  // Retry/Reconnect - LL state machine
  // - reconnect: for server overload/busy (429, 503, 502) and transient errors
  // - reattach: for network disconnects with uptream handles
  const rsm = new AixStreamRetry(0, 0); // keep off: client auto retry is not enabled (its policy is open, kb/modules/aix/AIX-TODO-errors.md)

  while (true) {

    // paced, unless every update was asked for (0): this generation takes turns with the others that stream
    // a fresh one per iteration: once disposed, it stays disposed
    const onPacedContentUpdate = !onPartialContentUpdate || !throttleParallelThreads ? undefined
      : streamingUpdatePacer.pace('aixChatGenerateContent', onPartialContentUpdate);

    // important: update the callback as we recreate the paced update every time
    reassembler.updateCallback = !onPartialContentUpdate ? undefined
      : _llRouteUpdates(accumulator_LL.generator, onPartialContentUpdate, onPacedContentUpdate ?? onPartialContentUpdate);

    try {

      // let particleStream: AsyncIterable<AixWire_Particles.ChatGenerateOp, void>;
      const particleStream = !accumulator_LL.generator.upstreamHandle ? (

        // AIX Fesh from Chat Input - [CSF] Direct Execution
        clientSideChatGenerate ? clientSideChatGenerate(
          aixAccess,
          aixModel,
          aixChatGenerate,
          aixContext,
          wireStreaming,
          aixConnectionOptions,
          abortSignal,
        ) :
        // AIX Fresh from Chat Input - tRPC
        await apiStream.aix.chatGenerateContent.mutate({
          access: aixAccess,
          model: aixModel,
          chatGenerate: aixChatGenerate,
          context: aixContext,
          streaming: wireStreaming,
          connectionOptions: aixConnectionOptions,
        }, { signal: abortSignal })

      ) : (

        // AIX Reattach from Upstream Handle - [CSF] - bypasses edge runtime, no 5-min timeout
        clientSideReattachUpstream ? clientSideReattachUpstream(
          aixAccess,
          accumulator_LL.generator.upstreamHandle,
          aixContext,
          wireStreaming,
          aixConnectionOptions,
          abortSignal,
        ) :
        // AIX Reattach from Upstream Handle - tRPC
        await apiStream.aix.upstreamReattachContent.mutate({
          access: aixAccess,
          upstreamHandle: accumulator_LL.generator.upstreamHandle,
          context: aixContext,
          streaming: wireStreaming,
          connectionOptions: aixConnectionOptions,
        }, { signal: abortSignal })

      );

      /**
       * Stream Consumption Loop - MUST be synchronous (no awaits).
       *
       * Critical: This loop only enqueues particles without awaiting processing.
       * If we await async work here, tRPC closes the connection while we're blocked,
       * causing "closed connection" exceptions when resuming. Processing happens in
       * ContentReassembler's background promise chain.
       *
       * Error handling split (see the channel map in aix.client.errors.ts):
       * - This catch [Error Channel 1]: tRPC/network/transport errors (connection, stream, abort) -> aixClassifyStreamingError
       * - Reassembler catch [Error Channel 2]: particle-processing errors (malformed particles, async work) -> aixClassifyReassemblyError
       */
      for await (const particle of particleStream)
        reassembler.enqueueWireParticle(particle);

      // [CSF] generators end cleanly on abort (unlike tRPC which throws) - route to catch
      abortSignal.throwIfAborted();

      // dispose of the paced update before the await, as we're done basically
      onPacedContentUpdate?.dispose();

      // synchronize any pending async tasks
      await reassembler.waitForWireComplete();

      // a Stop during the drain leaves the rest of the backlog unprocessed: with no end applied, a Stop, not a missing end
      if (abortSignal.aborted && !reassembler.hasWireEnd)
        reassembler.setClientAborted();

      break; // -> terminal: completed

    } catch (error: any) {

      // dispose of the paced update, as we're into error handling mode now
      onPacedContentUpdate?.dispose();

      // drain in-flight processing before any terminal/retry decision (prevents ghost fragments from mid-await particles)
      await reassembler.waitForWireComplete();


      // classify error: the record that fails the generation, or null for the user's Stop
      const issue = aixClassifyStreamingError(error, { aborted: abortSignal.aborted, path: aixAccess.clientSideFetch ? 'csf' : 'trpc' });

      // client-side-retry decision - the record's policy decides, the reattach handle from the accumulator the strategy (reattach vs reconnect)
      // after the verdict a throw says nothing about the generation (setClientExcepted logs it): no retry, which would wipe it
      const shallRetry = issue && !reassembler.hasVerdict ? rsm.shallRetry(issue, !!accumulator_LL.generator.upstreamHandle) : false;
      if (shallRetry && issue) {

        // notify UI of our ongoing retry attempt
        try {
          await reassembler.setClientRetrying(shallRetry.strategy, aixIssuePlainText(issue), shallRetry.attemptNumber, 0, shallRetry.delayMs, issue.httpStatus, issue.causeCode);
          await onPartialContentUpdate?.(accumulator_LL);
        } catch (_) {
          // ignore notification errors
        }

        // delay then retry
        const stepResult = await rsm.delayedStep(shallRetry.delayMs, abortSignal);
        if (stepResult === 'completed')
          continue; // -> retry: loop

        // the user stopped during the backoff: a Stop, not the failure that was being retried
        reassembler.setClientAborted();
        break; // -> terminal: aborted
      }

      // Terminal: not retryable. A Stop after the wire end was applied leaves the end standing, as on the success path
      if (!issue) {
        if (!reassembler.hasWireEnd)
          reassembler.setClientAborted();
      } else
        reassembler.setClientExcepted(issue);
      break; // -> terminal: failed or aborted
    }
  }


  // Finalize - the stored stop reason, a missing end's record, the outcome
  const llResult = reassembler.finalizeReassembly();

  // final update bypasses the pacer entirely and contains complete content
  await onGenerateContentUpdate?.(llResult, true /* only true here */);

  return llResult;
}
