import { ANTHROPIC_API_PATHS, anthropicAccess, anthropicBetaFeatures } from '~/modules/llms/server/anthropic/anthropic.access';
import { DEEPSEEK_API_PATHS, OPENAI_API_PATHS, openAIAccess, OpenAIDialects } from '~/modules/llms/server/openai/openai.access';
import { bedrockAccessAsync, bedrockResolveRegion, bedrockURLMantle, bedrockURLRuntime } from '~/modules/llms/server/bedrock/bedrock.access';
import { geminiAccess } from '~/modules/llms/server/gemini/gemini.access';
import { ollamaAccess } from '~/modules/llms/server/ollama/ollama.access';
import { llmsDeepseekWire } from '~/modules/llms/shared/llm.isomorphic';

import { fetchResponseOrTRPCThrow, TRPCFetcherError } from '~/server/trpc/trpc.router.fetchers';

import type { AixAPI_Access, AixAPI_Model, AixAPI_ResumeHandle, AixAPIChatGenerate_Request, AixWire_Particles } from '../../api/aix.wiretypes';
import type { AixDemuxers } from '../stream.demuxers';

import { GeminiWire_API_Generate_Content } from '../wiretypes/gemini.wiretypes';
import { GeminiInteractionsWire_API_Interactions } from '../wiretypes/gemini.interactions.wiretypes';

import { aixAnthropicHostedFeatures, aixToAnthropicMessageCreate } from './adapters/anthropic.messageCreate';
import { aixToBedrockConverse } from './adapters/bedrock.converse';
import { aixToDeepseekMessageCreate } from './adapters/deepseek.messageCreate';
import { aixToGeminiGenerateContent } from './adapters/gemini.generateContent';
import { aixToGeminiInteractionsCreate } from './adapters/gemini.interactionsCreate';
import { aixToOpenAIChatCompletions } from './adapters/openai.chatCompletions';
import { aixToOpenAIResponses, openAIDialectToRspVendor } from './adapters/openai.responsesCreate';
import { OpenAIContainerKeepAlive } from './adapters/openai.companion-containerKeepAlive';
import { aixToXAIResponses } from './adapters/xai.responsesCreate';

import type { IParticleTransmitter } from './parsers/IParticleTransmitter';
import { createAnthropicFileInlineCompanion } from './parsers/anthropic.companion-fileInline';
import { anthropicThinkingOrigins, createAnthropicMessageParser, createAnthropicMessageParserNS } from './parsers/anthropic.parser';
import { createBedrockConverseParserNS, createBedrockConverseStreamParser } from './parsers/bedrock-converse.parser';
import { createDeepseekMessagesParser } from './parsers/deepseek.messages.parser';
import { createGeminiGenerateContentResponseParser } from './parsers/gemini.parser';
import { createGeminiInteractionsParserNS, createGeminiInteractionsParserSSE } from './parsers/gemini.interactions.parser';
import { createGeminiInteractionsUsageBackfillCompanion } from './parsers/gemini.interactions.companion-usageBackfill';
import { createOpenAIChatCompletionsChunkParser, createOpenAIChatCompletionsParserNS } from './parsers/openai.parser';
import { createOpenAIResponseParserNS, createOpenAIResponsesEventParser } from './parsers/openai.responses.parser';
import { createPerplexityUsageCompanion } from './parsers/perplexity.companion-usage';


// -- Dispatch types --

/** OpenAI-compatible dialects that serve ONLY the Responses API (every model), regardless of the per-model vndOaiResponsesAPI flag */
const RESPONSES_ONLY_DIALECTS: ReadonlySet<OpenAIDialects> = new Set<OpenAIDialects>([
  'metaai', // Meta Muse models: Responses is the only Meta surface carrying reasoning across turns
  'sakanaai', // Sakana Fugu models: tools, multimodal, reasoning
  'xai', // all xAI models (own adapter)
]);


export type ChatGenerateDispatch = {
  request: ChatGenerateDispatchRequest;
  /** Used by dialects that need multi-step I/O. The returned response is consumed normally via demuxerFormat/chatGenerateParse */
  customConnect?: (signal: AbortSignal) => Promise<Response>;
  /** the connect runs once: a retried request would repeat a side effect upstream (a second billable run) */
  connectNoRetry?: true;
  bodyTransform?: AixDemuxers.StreamBodyTransform;
  /** Source of truth for the consumer mode: null = NS */
  demuxerFormat: null | AixDemuxers.StreamDemuxerFormat;
  chatGenerateParse: ChatGenerateParseFunction;
  /** attachments living for this dispatch: lifecycle hooks and 1:1 particle mappers, in order (see ChatGenerateDispatchCompanion) */
  companions?: ChatGenerateDispatchCompanion[];
  /** what this request leaves out of what the user set (a tool the model cannot take): sent before any content, once per message */
  notices?: ChatGenerateDispatchNotice[];
};

/** A notice about the request itself: always an input transform, so it is stored and shown as one (it yields to an error card) */
export type ChatGenerateDispatchNotice = Extract<AixWire_Particles.PartParticleOp, { p: 'vnt', nt: 'input-transform' }>;

export type ChatGenerateDispatchRequest =
  | { url: string, headers: HeadersInit, method: 'POST', body: object }
  | { url: string, headers: HeadersInit, method: 'GET' };

export type ChatGenerateParseContext = {
  // whether the operation retrier has attempts left for an error of this class: the HTTP(-equivalent) status, or the upstream code when
  // one has a profile of its own (upstreamRetryProfile) - parsers throw OperationRetrySignal only if true, carrying the same status and code
  hasRetriesForHttpStatus: (httpStatus?: number, upstreamCode?: string) => boolean;
};

export type ChatGenerateParseFunction = ((partTransmitter: IParticleTransmitter, eventData: string, eventName?: string, context?: ChatGenerateParseContext) => void) & {
  /**
   * Called once when the read is over, before the end is sent: a parser that kept an event aside for the next one states it now.
   * `closed`: the service closed the body with no end from the dialect (not a read that threw, not an abort)
   */
  onReadEnd?: (partTransmitter: IParticleTransmitter, closed: boolean) => void;
};

/**
 * A dispatch companion: an attachment that lives for one dispatch. In array order, the executor runs `onStart` before
 * connecting, maps every emitted particle 1:1 through `onParticle` (return the input to pass it through), and runs `onEnd`
 * in `finally` on every exit: normal end, a thrown retry or continuation signal, a consumer closing the generator. Hooks are
 * best effort: a throw is logged and never ends the dispatch; a throwing `onParticle` passes its particle through unchanged.
 *
 * `csfUnsafe` marks a companion the browser cannot run (e.g. it fetches vendor files that block CORS): the CSF entry strips it
 * and the ContentReassembler's client transforms take over on the same particles.
 */
export type ChatGenerateDispatchCompanion = {
  name: string;
  csfUnsafe?: true;
  onStart?: (intakeAbortSignal: AbortSignal) => void;
  onParticle?: (particle: AixWire_Particles.ChatGenerateOp) => AixWire_Particles.ChatGenerateOp | Promise<AixWire_Particles.ChatGenerateOp>;
  onEnd?: () => void;
};


// -- Specialized Implementations -- Core of Server-side AI Vendors abstraction --

/**
 * Specializes to the correct vendor a request for chat generation
 */
export async function createChatGenerateDispatch(access: AixAPI_Access, model: AixAPI_Model, chatGenerate: AixAPIChatGenerate_Request, streaming: boolean, sessionAffinityId: string | undefined, enableResumability: boolean): Promise<ChatGenerateDispatch> {

  const { dialect } = access;
  switch (dialect) {
    case 'anthropic': {

      const hostedFeatures = aixAnthropicHostedFeatures(model, chatGenerate);

      // Build the request body from model + chat parameters
      const anthropicBody = aixToAnthropicMessageCreate('anthropic', model, chatGenerate, streaming, hostedFeatures);

      // [Anthropic, 2026-02-01] Service-level inference geo routing (e.g. "us")
      if (access.anthropicInferenceGeo)
        anthropicBody.inference_geo = access.anthropicInferenceGeo;

      return {
        request: {
          ...anthropicAccess(access, ANTHROPIC_API_PATHS.messages, hostedFeatures),
          method: 'POST',
          body: anthropicBody,
        },
        demuxerFormat: streaming ? 'fast-sse' : null,
        chatGenerateParse: (streaming ? createAnthropicMessageParser : createAnthropicMessageParserNS)(() => anthropicThinkingOrigins(chatGenerate.chatSequence, anthropicBody.messages)),
        companions: !model.vndAntTransformInlineFiles ? undefined : [createAnthropicFileInlineCompanion(
          anthropicAccess(access, ANTHROPIC_API_PATHS.files, hostedFeatures),
          model.vndAntTransformInlineFiles,
        )],
      };
    }

    case 'bedrock': {
      switch (model.vndBedrockAPI) {

        // [Bedrock Converse] Bedrock-native API, preferred for Amazon models and useful in others too
        case 'converse': {
          const converseUrl = bedrockURLRuntime(bedrockResolveRegion(access), model.id, 'converse', streaming);
          const converseBody = aixToBedrockConverse(model, chatGenerate);
          return {
            request: {
              ...await bedrockAccessAsync(access, 'POST', converseUrl, converseBody),
              method: 'POST' as const,
              body: converseBody,
            },
            bodyTransform: streaming ? 'aws-eventstream-binary' : null,
            demuxerFormat: streaming ? 'fast-sse' : null,
            chatGenerateParse: streaming ? createBedrockConverseStreamParser() : createBedrockConverseParserNS(),
          };
        }

        // [Bedrock Invoke] Anthropic-native InvokeModel API
        case 'invoke-anthropic':
          const invokeUrl = bedrockURLRuntime(bedrockResolveRegion(access), model.id, 'invoke', streaming);

          // body
          const bedrockHostedFeatures = aixAnthropicHostedFeatures(model, chatGenerate, 'bedrock');
          // NOTE: the 'bedrock' target already removed the fields Bedrock's schema rejects (effort, speed).
          // What's left below is envelope translation only: the Anthropic schema requires these, Bedrock
          // carries the same information in the URL/body instead - so they cannot be dropped adapter-side.
          const bedrockAnthropicBody: Record<string, any> = aixToAnthropicMessageCreate('bedrock', model, chatGenerate, streaming, bedrockHostedFeatures);
          delete bedrockAnthropicBody.model; // model in path
          delete bedrockAnthropicBody.stream; // streaming behavior in path
          // headers['anthropic-version'] -> body
          bedrockAnthropicBody.anthropic_version = 'bedrock-2023-05-31';
          // headers['anthropic-beta'] -> body (note: model.id won't match PER_MODEL keys, and that's fine)
          bedrockAnthropicBody.anthropic_beta = anthropicBetaFeatures(bedrockHostedFeatures);
          if (!bedrockAnthropicBody.anthropic_beta?.length)
            delete bedrockAnthropicBody.anthropic_beta;

          return {
            request: {
              ...await bedrockAccessAsync(access, 'POST', invokeUrl, bedrockAnthropicBody),
              method: 'POST',
              body: bedrockAnthropicBody,
            },
            bodyTransform: streaming ? 'aws-eventstream-binary' : null,
            demuxerFormat: streaming ? 'fast-sse' : null,
            chatGenerateParse: (streaming ? createAnthropicMessageParser : createAnthropicMessageParserNS)(() => anthropicThinkingOrigins(chatGenerate.chatSequence, bedrockAnthropicBody.messages)),
          };

        // [Bedrock Mantle] OpenAI Chat Completions-compatible API for non-Anthropic models
        case 'mantle':
          const mantleUrl = bedrockURLMantle(bedrockResolveRegion(access), '/v1/chat/completions');
          const mantleBody = aixToOpenAIChatCompletions('openai', model, chatGenerate, streaming);
          return {
            request: {
              ...await bedrockAccessAsync(access, 'POST', mantleUrl, mantleBody),
              method: 'POST',
              body: mantleBody,
            },
            demuxerFormat: streaming ? 'fast-sse' : null,
            chatGenerateParse: streaming ? createOpenAIChatCompletionsChunkParser() : createOpenAIChatCompletionsParserNS(),
          };

        // [Bedrock Mantle Responses] OpenAI Responses-compatible API - required by OpenAI frontier models (GPT-5.4+), which reject Chat Completions
        // NOTE: these models live on the '/openai/v1/responses' path, distinct from the '/v1/responses' path used by other models (per AWS model cards)
        case 'mantle-responses':
          const mantleResponsesUrl = bedrockURLMantle(bedrockResolveRegion(access), '/openai/v1/responses');
          // speaks the 'openai' dialect but is not OpenAI: it cannot resolve OpenAI's code-interpreter container, so code cells replay container-free
          const mantleResponsesBody = aixToOpenAIResponses('openai', { ...model, vndOaiContainerId: undefined }, chatGenerate, streaming, false /* no reattach support for the bedrock dialect, don't store upstream */);
          return {
            request: {
              ...await bedrockAccessAsync(access, 'POST', mantleResponsesUrl, mantleResponsesBody),
              method: 'POST',
              body: mantleResponsesBody,
            },
            demuxerFormat: streaming ? 'fast-sse' : null,
            chatGenerateParse: streaming ? createOpenAIResponsesEventParser('openai') : createOpenAIResponseParserNS('openai'),
          };

        default:
          const _exhaustiveCheck: never = model.vndBedrockAPI;
        // fallthrough, then throw
        case undefined:
          break;
      }
      throw new Error(`Unsupported '${model.vndBedrockAPI}' API.`);
    }

    case 'gemini':
      const requestedModelName = model.id.replace('models/', '');

      // [Gemini Interactions API - ALPHA TEST] SSE-native: POST with stream=true, upstream returns event-stream we pipe through the fast-sse demuxer.
      if (model.vndGeminiAPI === 'interactions-agent') {
        if (!streaming) console.warn(`[DEV] Gemini Interactions API - only supported in SSE mode, ignoring streaming=false for model ${model.id}`);
        // We rely on Google's DEFAULT schema (steps, since the 2026-05-26 flip) and deliberately do NOT
        // send an `Api-Revision` header: it is not CORS-safelisted, so on the client-side-fetch (direct
        // browser->Google) path it would trigger a preflight that the endpoint rejects, breaking direct
        // connections. The header was only useful to opt in BEFORE the default flip, which has passed.
        const request: ChatGenerateDispatchRequest = {
          ...geminiAccess(access, null, GeminiInteractionsWire_API_Interactions.postPath, false),
          method: 'POST',
          body: aixToGeminiInteractionsCreate(model, chatGenerate),
        };
        return {
          request,
          // No connect retry: a retried POST would create a second (billable) Deep Research interaction upstream. The fetcher's
          // error reaches the executor as is, so a 400/401/429 is an HTTP failure with its facts
          customConnect: (signal) => fetchResponseOrTRPCThrow({ ...request, signal, name: 'Aix.Gemini.Interactions.create', throwWithoutName: true }),
          connectNoRetry: true,
          /** Upstream hardcodes stream=true + background=true (required by deep-research agents) and has no non-streaming alternative. */
          demuxerFormat: 'fast-sse',
          chatGenerateParse: createGeminiInteractionsParserSSE(requestedModelName),
          // [2026-06-26, Interactions BUG] Interations Deep Research only: the live `interaction.completed` event omits `usage`,
          // so backfill token counts via a one-shot GET of the stored interaction. POST path ONLY - reattach/resume/recover
          // read the stored resource directly (usage already present), so they need no backfill.
          companions: [createGeminiInteractionsUsageBackfillCompanion(access)],
        };
      }

      const useV1Alpha = false; // !!model.vndGeminiShowThoughts || model.vndGeminiThinkingBudget !== undefined;
      return {
        request: {
          ...geminiAccess(access, model.id, streaming ? GeminiWire_API_Generate_Content.streamingPostPath : GeminiWire_API_Generate_Content.postPath, useV1Alpha),
          method: 'POST',
          body: aixToGeminiGenerateContent(model, chatGenerate, access.minSafetyLevel, false, streaming),
        },
        // we verified that 'fast-sse' works well with Gemini
        demuxerFormat: streaming ? 'fast-sse' : null,
        chatGenerateParse: createGeminiGenerateContentResponseParser(requestedModelName, streaming),
      };

    /**
     * Ollama has now an OpenAI compatibility layer for `chatGenerate` API, but still its own protocol for models listing.
     * - as such, we 'cast' here to the dispatch to an OpenAI dispatch, while using Ollama access
     * - we still use the ollama.router for the models listing and administration APIs
     *
     * For reference we show the old code for body/demuxerFormat/chatGenerateParse also below
     */
    case 'ollama':
      return {
        request: {
          ...ollamaAccess(access, OPENAI_API_PATHS.chatCompletions), // use the OpenAI-compatible endpoint
          method: 'POST',
          // body: ollamaChatCompletionPayload(model, _hist, streaming),
          body: aixToOpenAIChatCompletions('openai', model, chatGenerate, streaming),
        },
        // demuxerFormat: streaming ? 'json-nl' : null,
        demuxerFormat: streaming ? 'fast-sse' : null,
        // chatGenerateParse: createDispatchParserOllama(),
        chatGenerateParse: streaming ? createOpenAIChatCompletionsChunkParser() : createOpenAIChatCompletionsParserNS(),
      };

    default:
      const _exhaustiveCheck: never = dialect;
    // fallthrough
    case 'alibaba':
    case 'azure':
    case 'cerebras':
    case 'cohere':
    case 'deepseek':
    case 'groq':
    case 'lmstudio':
    case 'localai':
    case 'metaai':
    case 'mistral':
    case 'modular':
    case 'moonshot':
    case 'neurorouters':
    case 'nvidianim':
    case 'openai':
    case 'openrouter':
    case 'perplexity':
    case 'sakanaai':
    case 'togetherai':
    case 'xai':
    case 'zai':

      // [DeepSeek Messages] DeepSeek's own host speaks Anthropic Messages. Chat Completions, below, stays for custom hosts
      // and as the way back: the service's API Protocol decides, with the host (llmsDeepseekWire)
      if (dialect === 'deepseek' && llmsDeepseekWire(access.dsProtocol, access.oaiHost) === 'messages')
        return {
          request: {
            ...openAIAccess(access, model.id, DEEPSEEK_API_PATHS.messages),
            method: 'POST',
            body: aixToDeepseekMessageCreate(model, chatGenerate, streaming),
          },
          demuxerFormat: streaming ? 'fast-sse' : null,
          chatGenerateParse: createDeepseekMessagesParser(streaming),
        };

      // newer: OpenAI Responses API - per model (vndOaiResponsesAPI) or for the dialects served on Responses only
      const isResponsesAPI = !!model.vndOaiResponsesAPI || RESPONSES_ONLY_DIALECTS.has(dialect);
      if (isResponsesAPI) {
        // parser namespace for the reasoning continuity blobs (vendor-private keys + server-side ids), see the note below
        const responsesVendor = openAIDialectToRspVendor(dialect);
        /**
         * xAI uses its own Responses API adapter.
         *
         * Key differences from OpenAI Responses API:
         * - No 'instructions' field - system content prepended to first user message
         * - xAI-native tools: web_search, x_search, code_execution
         * - Tool calls come in single chunks
         *
         * Note: Response format is compatible with OpenAI parser.
         */
        const openAIResponsesBody = dialect !== 'xai' ? aixToOpenAIResponses(dialect, model, chatGenerate, streaming, enableResumability) : null;
        const responsesBody = openAIResponsesBody ?? aixToXAIResponses(model, chatGenerate, streaming, enableResumability); // xAI has its own Responses adapter
        return {
          request: {
            ...openAIAccess(access, model.id, OPENAI_API_PATHS.responses),
            method: 'POST',
            body: responsesBody,
          },
          demuxerFormat: streaming ? 'fast-sse' : null,
          // IMPORTANT: tag the parser with the actual vendor so reasoning continuity blobs
          // (encrypted_content + rs_... id) land in the matching _vnd namespace and never leak
          // across providers (different keys + different server-side state).
          chatGenerateParse: streaming
            ? createOpenAIResponsesEventParser(responsesVendor)
            : createOpenAIResponseParserNS(responsesVendor),
          // [OpenAI] a pro-mode run with the sandbox declared outlives its containers' 20 minute idle expiry: keep them alive (#1211) - native dialect only, the others serve no containers API
          ...(dialect === 'openai' && openAIResponsesBody && OpenAIContainerKeepAlive.applies(openAIResponsesBody) ? { companions: [OpenAIContainerKeepAlive.companion(access)] } : {}),
        };
      }

      // default: industry-standard OpenAI ChatCompletions API with per-dialect extensions
      const chatCompletionsBody = aixToOpenAIChatCompletions(dialect, model, chatGenerate, streaming, sessionAffinityId);

      // [OpenRouter] Service-level provider routing parameter
      if (dialect === 'openrouter' && access.orRequireParameters)
        chatCompletionsBody.provider = { ...chatCompletionsBody.provider, require_parameters: true };

      // [OpenRouter] its counter of executed server tool calls covers every tool: fetches can be told apart only when
      // the fetch tool is requested and web search is the only other server tool
      const ortFetchCountable = dialect === 'openrouter' && !!chatCompletionsBody.tools?.some(tool => tool.type === 'openrouter:web_fetch')
        && chatCompletionsBody.tools.every(tool => !tool.type.startsWith('openrouter:') || tool.type === 'openrouter:web_search' || tool.type === 'openrouter:web_fetch');

      return {
        request: {
          ...openAIAccess(access, model.id, OPENAI_API_PATHS.chatCompletions),
          method: 'POST',
          body: chatCompletionsBody,
        },
        demuxerFormat: streaming ? 'fast-sse' : null,
        chatGenerateParse: streaming ? createOpenAIChatCompletionsChunkParser(ortFetchCountable) : createOpenAIChatCompletionsParserNS(ortFetchCountable),
        ...(dialect === 'perplexity' && { companions: [createPerplexityUsageCompanion()] }),
      };

  }
}


/**
 * Specializes to the correct vendor a request for reattaching to an in-progress upstream run.
 * - OpenAI Responses API: GET /v1/responses/{id} to resume streaming from a response id
 * - Gemini Interactions API: GET-poll /v1beta/interactions/{id} to resume a Deep Research run
 */
export async function createChatGenerateResumeDispatch(access: AixAPI_Access, resumeHandle: AixAPI_ResumeHandle, streaming: boolean): Promise<ChatGenerateDispatch> {

  const { dialect } = access;
  switch (dialect) {
    case 'azure':
    case 'openai':
    case 'openrouter':

      // ASSUME the OpenAI Responses API - https://platform.openai.com/docs/api-reference/responses/get
      if (resumeHandle.uht !== 'vnd.oai.responses')
        throw new Error(`Resume handle mismatch for ${dialect}: expected 'vnd.oai.responses', got '${resumeHandle.uht}'`);
      const { url, headers } = openAIAccess(access, '', `${OPENAI_API_PATHS.responses}/${resumeHandle.runId /* OpenAI response.id */}`);
      const queryParams = new URLSearchParams({
        stream: streaming ? 'true' : 'false',
        ...(!!resumeHandle.startingAfter && { starting_after: resumeHandle.startingAfter.toString() }),
        // include_obfuscation: ...
      });

      return {
        request: { url: `${url}?${queryParams.toString()}`, method: 'GET', headers },
        demuxerFormat: streaming ? 'fast-sse' : null,
        chatGenerateParse: streaming ? createOpenAIResponsesEventParser('openai') : createOpenAIResponseParserNS('openai'),
      };

    case 'gemini': {
      // [Gemini Interactions] Reattach: SSE replay (?stream=true) or JSON snapshot (no query). See kb/modules/LLM-gemini-interactions.md.
      if (resumeHandle.uht !== 'vnd.gem.interactions')
        throw new Error(`Resume handle mismatch for gemini: expected 'vnd.gem.interactions', got '${resumeHandle.uht}'`);
      const { url: _baseUrl, headers: _headers } = geminiAccess(access, null, GeminiInteractionsWire_API_Interactions.getPath(resumeHandle.runId /* Gemini interaction.id */), false);
      // No `Api-Revision` header here either - it breaks the client-side-fetch (direct) path via CORS preflight; we ride Google's default steps schema. See the create POST.
      return {
        request: { url: streaming ? `${_baseUrl}${_baseUrl.includes('?') ? '&' : '?'}stream=true` : _baseUrl, method: 'GET', headers: _headers },
        demuxerFormat: streaming ? 'fast-sse' : null,
        chatGenerateParse: streaming
          ? createGeminiInteractionsParserSSE(null /* model name unknown at resume time - caller's DMessage already has it */)
          : createGeminiInteractionsParserNS(null),
      };
    }

    default:
      const _exhaustiveCheck: never = dialect;
    // fallthrough
    case 'alibaba':
    case 'anthropic':
    case 'bedrock':
    case 'cerebras':
    case 'cohere':
    case 'deepseek':
    case 'groq':
    case 'lmstudio':
    case 'localai':
    case 'metaai':
    case 'mistral':
    case 'modular':
    case 'moonshot':
    case 'neurorouters':
    case 'nvidianim':
    case 'ollama':
    case 'perplexity':
    case 'sakanaai':
    case 'togetherai':
    case 'xai':
    case 'zai':
      // Throw on unsupported protocols (Azure and OpenRouter are speculatively supported)
      throw new Error(`Resume not supported for dialect: ${dialect}`);

  }
}


// -- Delete Upstream Handle --

export type ChatGenerateDeleteResult = {
  ok: boolean; // server-side acknowledged removal (2xx or 404-already-gone)
  httpStatus?: number;
  message?: string; // optional detail, typically present on failure
};

/**
 * Delete an upstream-stored run by handle. One-shot DELETE, no streaming, no parser.
 * Symmetric to `createChatGenerateResumeDispatch` but terminal: removes the server-side
 * resource so no future reattach is possible.
 *
 * Policy:
 * - 2xx -> ok: true
 * - 404 -> ok: true (already gone upstream; caller should clear the local handle)
 * - everything else -> ok: false with status/message for the caller to render
 * - abort passes through as a thrown AbortError/TRPCFetcherError
 *
 * NOTE on provider semantics (observed 2026-04-23):
 * - Gemini: returns 200 for any valid-shaped interaction id, whether it actually existed or not.
 *   So `ok: true` here means "the handle is now terminal for reattach purposes", NOT "we proved
 *   a deletion happened". Fine for our UX contract (button disappears, reattach will fail).
 * - OpenAI Responses: TBA
 * - Don't surface a "deleted successfully" message to users based on `ok` alone - it'd overclaim.
 */
export async function executeChatGenerateDelete(access: AixAPI_Access, handle: AixAPI_ResumeHandle, abortSignal: AbortSignal): Promise<ChatGenerateDeleteResult> {
  const { dialect } = access;

  let url: string;
  let headers: HeadersInit;
  let name: string;

  switch (dialect) {
    case 'gemini':
      if (handle.uht !== 'vnd.gem.interactions')
        throw new Error(`Delete handle mismatch for gemini: expected 'vnd.gem.interactions', got '${handle.uht}'`);

      // Gemini: cancel the background run first (stops token generation), then DELETE the stored record.
      // The DELETE endpoint only removes the resource; it does NOT cancel an in-flight run.
      // Cancel may 404 "Method not found" on the Developer API (API-key mode, googleapis/python-genai#1971) -
      // we log the outcome and proceed to DELETE so local cleanup still happens.
      const { url: cancelUrl, headers: cancelHeaders } = geminiAccess(access, null, GeminiInteractionsWire_API_Interactions.cancelPath(handle.runId), false);
      try {
        const cancelResp = await fetchResponseOrTRPCThrow({ url: cancelUrl, method: 'POST', body: {}, headers: cancelHeaders, signal: abortSignal, name: 'Aix.Gemini.Interactions.cancel', throwWithoutName: true });
        console.log(`[AIX] Gemini.Interactions.cancel: ok=${cancelResp.ok} status=${cancelResp.status}`);
      } catch (error: any) {
        if (abortSignal.aborted) throw error;
        const status = error instanceof TRPCFetcherError ? error.httpStatus : undefined;
        console.log(`[AIX] Gemini.Interactions.cancel: failed status=${status ?? '?'} msg=${error?.message ?? 'unknown'}`);
      }

      ({ url, headers } = geminiAccess(access, null, GeminiInteractionsWire_API_Interactions.deletePath(handle.runId), false));
      name = 'Aix.Gemini.Interactions.delete';
      break;

    case 'azure':
    case 'openai':
    case 'openrouter':
      if (handle.uht !== 'vnd.oai.responses')
        throw new Error(`Delete handle mismatch for ${dialect}: expected 'vnd.oai.responses', got '${handle.uht}'`);
      ({ url, headers } = openAIAccess(access, '', `${OPENAI_API_PATHS.responses}/${handle.runId}`));
      name = `Aix.${dialect}.Responses.delete`;
      break;

    default:
      throw new Error(`Delete not supported for dialect '${dialect}'`);
  }

  try {
    const response = await fetchResponseOrTRPCThrow({ url, method: 'DELETE', headers, signal: abortSignal, name, throwWithoutName: true });
    return { ok: response.ok, httpStatus: response.status };
  } catch (error: any) {
    if (abortSignal.aborted) throw error; // let the caller handle abort
    // 404 = already removed upstream; treat as success so the client clears its handle
    if (error instanceof TRPCFetcherError && error.httpStatus === 404)
      return { ok: true, httpStatus: 404, message: 'Already removed upstream' };
    return {
      ok: false,
      httpStatus: error instanceof TRPCFetcherError ? error.httpStatus : undefined,
      message: error?.message || 'Delete failed',
    };
  }
}
