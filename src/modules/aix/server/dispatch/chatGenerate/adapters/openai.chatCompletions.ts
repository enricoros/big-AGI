import * as z from 'zod/v4';

import type { OpenAIDialects } from '~/modules/llms/server/openai/openai.access';

import { AixAPI_Model, AixAPIChatGenerate_Request, AixMessages_ChatMessage, AixMessages_SystemMessage, AixParts_DocPart, AixParts_InlineAudioPart, AixParts_MetaInReferenceToPart, AixTools_ToolDefinition, AixTools_ToolsPolicy } from '../../../api/aix.wiretypes';
import { OpenAIWire_API_Chat_Completions, OpenAIWire_ContentParts, OpenAIWire_Messages } from '../../wiretypes/openai.wiretypes';

import { AIX_FORCED_TOOLS_HINT_TEXT, AIX_MISSING_TOOL_RESULT_TEXT, aixFnv1aHex, aixSpillShallFlush, aixSpillSystemToUser, approxDocPart_To_String, approxMediaUrlPart_To_String } from './adapters.common';


//
// OpenAI API - Chat Adapter - Implementation Notes
//
// - only supports N=1, mainly because the whole ecosystem downstream only supports N=1
// - not implemented: top_p, parallel_tool_calls, seed (deprecated), stop, user (deprecated -> safety_identifier, prompt_cache_key)
// - fully ignored at the moment: frequency_penalty, presence_penalty, logit_bias, logprobs, top_logprobs
// - impedence mismatch: see the notes in the message conversion function for additional decisions, including:
//   - doc parts embedded as markdown text
//   - image parts embedded as base64 data URLs
//   - all tool calls embedded as function calls, and multiple will be batched together
//

// configuration
const hotFixOnlySupportN1 = true;
const hotFixPreferArrayUserContent = true;
const hotFixForceImageContentPartOpenAIDetail: 'auto' | 'low' | 'high' = 'high';
const hotFixSquashTextSeparator = '\n\n\n---\n\n\n';
const approxSystemMessageJoiner = '\n\n---\n\n';
const orSendStickyClientSessionId = true; // [OpenRouter] send a CLIENT-GENERATED session_id (OR does not issue one) for provider-sticky routing (prompt-cache continuity) - disable switch, just in case


type TRequest = OpenAIWire_API_Chat_Completions.Request;
type TRequestMessages = TRequest['messages'];

export function aixToOpenAIChatCompletions(openAIDialect: OpenAIDialects, model: AixAPI_Model, _chatGenerate: AixAPIChatGenerate_Request, streaming: boolean, sessionAffinityId?: string): TRequest {

  // Pre-process CGR - approximate spill of System to User message
  const chatGenerate = aixSpillSystemToUser(_chatGenerate);

  // Dialect incompatibilities -> Hotfixes
  // [DeepSeek, 2026-04-24] V4 doesn't require strict alternation but we keep coalescing for cleanliness; the reducer only merges assistant/user, tool messages stay separate (parallel tool_calls).
  const hotFixAlternateUserAssistantRoles = openAIDialect === 'deepseek' || openAIDialect === 'perplexity';
  const hotFixRemoveEmptyMessages = openAIDialect === 'moonshot' || openAIDialect === 'perplexity'; // [Moonshot, 2026-02-10] consecutive assistant messages (empty + content) break Moonshot - coalesce to fix
  const hotFixRemoveStreamOptions = openAIDialect === 'azure' || openAIDialect === 'mistral';
  const hotFixThrowCannotFC =
    // [OpenRouter] 2025-10-02: do not throw, rather let it fail if upstream has issues
    // openAIDialect === 'openrouter' || /* OpenRouter FC support is not good (as of 2024-07-15) */
    openAIDialect === 'perplexity';

  // Model incompatibilities -> Hotfixes

  // [OpenAI] max_tokens is now fully deprecated in favor of max_completion_tokens for all OpenAI models
  const hotFixUseMaxCompletionTokens = openAIDialect === 'openai' || openAIDialect === 'azure';

  // [OpenAI] - o-family and reasoning models: strip temperature/top_p (5.2+ take them only at effort 'none'), use developer role instead of system
  const hotFixOpenAIOFamily = (openAIDialect === 'openai' || openAIDialect === 'azure')
    && ['gpt-6', 'gpt-5', 'o4', 'o3', 'o1'].some(_id => model.id === _id || model.id.startsWith(_id + '-') || model.id.startsWith(_id + '.'));

  // Throw if function support is needed but missing
  if (chatGenerate.tools?.length && hotFixThrowCannotFC)
    throw new Error('This service does not support function calls');

  // Convert the chat messages to the OpenAI 4-Messages format
  let chatMessages = _toOpenAIMessages(openAIDialect, model.id, chatGenerate.systemMessage, chatGenerate.chatSequence, hotFixOpenAIOFamily);

  // Pair every interior tool call with a tool message, or the request is rejected wholesale
  _fixPairInteriorToolCalls(chatMessages);

  // Apply hotfixes

  if (hotFixRemoveEmptyMessages)
    chatMessages = _fixRemoveEmptyMessages(chatMessages);

  if (hotFixAlternateUserAssistantRoles)
    chatMessages = _fixAlternateUserAssistantRoles(chatMessages);

  // [OpenRouter, 2026-07-10] Anthropic rejects >4 cache_control blocks ("A maximum of 4 blocks with
  // cache_control may be provided. Found 5.", verified via OR on all its Anthropic routes) - manual
  // 'Cache up to here' flags can stack beyond the auto policy's 3. Keep the trailing 4: breakpoints
  // cache prefixes, so earlier ones are redundant with later ones.
  if (openAIDialect === 'openrouter')
    _capTrailingCacheBreakpoints(chatMessages, 4);

  // Forced tool use ('any') -> tool_choice 'auto' + a steering hint in the system message, where the vendor rejects or mishandles
  // the forced choice; the hint keeps the call rate of the single-tool callers at forced level (mirrors the native Anthropic adapter).
  // This one condition drives both the hint and _toOpenAIToolChoice.
  // [OpenRouter] every model: whether a forced call is accepted depends on the upstream provider, and OR relays its 400
  //   (Anthropic Fable/Mythos 5.x, Opus and Sonnet 5.5: 'tool_choice: type "tool" and "any" are not supported for this model.';
  //   Opus and Sonnet 5.6: 'This model does not support forced tool use. Use automatic tool choice.';
  //   the Muse models served by Meta: 'only "auto" is supported')
  // [Moonshot, 2026-08-17] 'required' 400s while thinking is on (k2.5/k2.6/k2.7-code, probed); K3 and thinking-off requests accept it
  // [Mistral, 2026-11-09, hypothesis: forcing constrains the call, not the content before it] 'required' and 'any' are accepted, but
  //   Small 4 writes the answer as text before the forced call, at times a runaway that hits the token cap before any call;
  //   'auto' + the hint returns the bare call (forced calls on Ministral 8B and Large 3 are clean)
  const hotFixForcedToolsAsAuto = chatGenerate.toolsPolicy?.type === 'any' && (
    openAIDialect === 'openrouter'
    || openAIDialect === 'mistral'
    || (openAIDialect === 'moonshot' && model.reasoningEffort !== 'none' && !(model.id === 'k3' || model.id.startsWith('kimi-k3')))
  );
  if (hotFixForcedToolsAsAuto && chatGenerate.tools?.length) {
    const firstMessage = chatMessages[0];
    if (firstMessage?.role === 'system' && typeof firstMessage.content === 'string')
      firstMessage.content += '\n\n' + AIX_FORCED_TOOLS_HINT_TEXT;
    else
      chatMessages.unshift({ role: 'system', content: AIX_FORCED_TOOLS_HINT_TEXT });
  }

  // [DeepSeek, 2026-04-24] When tools are present and thinking isn't disabled, V4 demands reasoning_content on EVERY assistant message in history
  // Inject '' placeholder where missing; real reasoning is attached by _toOpenAIMessages
  if (openAIDialect === 'deepseek' && chatGenerate.tools?.length)
    for (const m of chatMessages)
      if (m.role === 'assistant' && m.reasoning_content === undefined)
        m.reasoning_content = '';


  // constrained output modes - both JSON and tool invocations
  // const strictJsonOutput = !!model.strictJsonOutput;
  const strictToolInvocations = !!model.strictToolInvocations;

  // Construct the request payload
  let payload: TRequest = {
    model: model.id,
    messages: chatMessages,
    tools: chatGenerate.tools && _toOpenAITools(chatGenerate.tools, strictToolInvocations),
    tool_choice: chatGenerate.toolsPolicy && _toOpenAIToolChoice(chatGenerate.toolsPolicy, hotFixForcedToolsAsAuto),
    parallel_tool_calls: undefined,
    max_tokens: model.maxTokens !== undefined ? model.maxTokens : undefined,
    ...(model.temperature !== null ? { temperature: model.temperature !== undefined ? model.temperature : undefined } : {}),
    top_p: undefined,
    n: hotFixOnlySupportN1 ? undefined : 0, // NOTE: we choose to not support this at the API level - most downstram ecosystem supports 1 only, which is the default
    stream: streaming,
    stream_options: streaming ? { include_usage: true } : undefined,
    response_format: model.strictJsonOutput ? {
      type: 'json_schema',
      json_schema: {
        name: model.strictJsonOutput.name || 'response',
        description: model.strictJsonOutput.description,
        schema: model.strictJsonOutput.schema,
        strict: true,
      },
    } : undefined,
    seed: undefined,
    stop: undefined,
    user: undefined,
  };

  // Top-P instead of temperature
  if (model.topP !== undefined) {
    delete payload.temperature;
    payload.top_p = model.topP;
  }

  // [OpenAI] Vendor-specific output modalities configuration
  const outputsText = model.acceptsOutputs.includes('text');
  const outputsAudio = model.acceptsOutputs.includes('audio');
  const outputsImages = model.acceptsOutputs.includes('image')
    || !!model.vndOaiImageGeneration; // this is here because when used in 'sweep' the 'acceptsOutputs' are not set yet
  if ((openAIDialect === 'openai' || openAIDialect === 'openrouter') && (outputsAudio || outputsImages)) {
    // set output modalities
    const modalities = new Set(payload.modalities || []);
    if (outputsText) modalities.add('text');
    if (outputsAudio) modalities.add('audio');
    // [OpenRouter, 2025-12-31] Extension for image output through the OpenAI ChatCompletions protocol
    if (/*openAIDialect === 'openrouter' &&*/ outputsImages) modalities.add('image');
    payload.modalities = Array.from(modalities);

    // configure audio output
    if (outputsAudio)
      payload.audio = {
        voice: 'alloy', // FIXME: have the voice be selectable
        format: 'pcm16', // only supported value for streaming
      };

    // [OpenRouter, 2025-12-31] Extension for image output configuration through OpenAI ChatCompletions protocol
    if (openAIDialect === 'openrouter' && (model.vndGeminiAspectRatio || model.vndGeminiImageSize)) {
      payload.image_config = { ...payload.image_config || {} };
      if (model.vndGeminiAspectRatio)
        payload.image_config.aspect_ratio = model.vndGeminiAspectRatio;
      if (model.vndGeminiImageSize)
        payload.image_config.image_size = model.vndGeminiImageSize;
    }
  }

  // [2026-07-09, OpenAI] reasoning.mode is Responses-only on native OpenAI (OpenRouter tunnels it, see the OR block
  // below) - fail loud rather than silently dropping the param on other Chat Completions dispatches
  if (model.vndOaiReasoningMode && openAIDialect !== 'openrouter')
    throw new Error('OpenAI Chat Completions API does not support the Reasoning Mode parameter (Responses API only)');

  // [2026-09-03, OpenAI] processing tier (native and OpenRouter - other compatible hosts do not know it)
  if (model.vndOaiServiceTier && (openAIDialect === 'openai' || openAIDialect === 'openrouter')) {
    // [2026-09-29] 'ultrafast' is Responses-only on native Chat Completions (400); OpenRouter serves it
    if (model.vndOaiServiceTier === 'ultrafast' && openAIDialect === 'openai')
      throw new Error('OpenAI Chat Completions API does not support the Ultrafast service tier (Responses API only)');
    payload.service_tier = model.vndOaiServiceTier;
  }

  // [OpenAI] Vendor-specific reasoning effort
  const reasoningEffort = model.reasoningEffort; // ?? model.vndOaiReasoningEffort;
  if (reasoningEffort
    && openAIDialect !== 'openrouter' // OpenRouter has its own channeling of this
    && openAIDialect !== 'deepseek' && openAIDialect !== 'moonshot' && openAIDialect !== 'zai' // these map to thinking enabled/disabled (+ reasoning_effort passthrough) in the block below
    && openAIDialect !== 'alibaba' // Alibaba/Qwen ignores reasoning_effort; uses enable_thinking instead (block below)
    && openAIDialect !== 'nvidianim' // NVIDIA rejects unknown params and gpt-oss strictly validates reasoning_effort - dedicated block below
    && openAIDialect !== 'perplexity' // Perplexity has its own block below with stricter validation
  ) {
    // for: 'azure' | 'cerebras' | 'cohere' | 'groq' | 'lmstudio' | 'localai' | 'metaai' | 'mistral' | 'modular' | 'openai' | 'sakanaai' | 'togetherai' | 'xai'
    // [2026-09-22, OpenAI] GPT-6 here: 'max' 400s, and function tools 400 unless effort is 'none' (Sol, Luna) or always (Astra);
    // the native defs route GPT-6 over Responses, so only compatible hosts land on this path
    payload.reasoning_effort = reasoningEffort;
  }

  // [Moonshot] Kimi reasoning effort -> thinking mode, with reasoning_effort riding along: the K3 family honors low/high/max (and 'disabled', which its docs deny),
  //   K2.6 and K2.7 Code ignore the levels (live-probed 2026-12-21)
  // [Z.ai] GLM thinking mode: 'none' -> disabled, else enabled - https://docs.z.ai/guides/capabilities/thinking-mode. reasoning_effort rides
  //   along: which model honors which level is in zai.models.ts (<lineup>), and the levels offered are the catalog enumValues, not re-validated here.
  // [DeepSeek, 2026-04-23] V4 thinking control https://api-docs.deepseek.com/guides/thinking_mode; low/high/max scale the trace
  //   (on V4 'low' also skipped a hidden agentic preamble; gone on V4.1-Flash, probed 2026-09-12)
  if (reasoningEffort && (openAIDialect === 'deepseek' || openAIDialect === 'moonshot' || openAIDialect === 'zai')) {
    payload.thinking = { type: reasoningEffort !== 'none' ? 'enabled' : 'disabled' };
    if (reasoningEffort !== 'none') // effort takes effect only when thinking is enabled
      payload.reasoning_effort = reasoningEffort;
  }
  // [Z.ai] keep the reasoning_content sent back: without clear_thinking false, earlier turns' reasoning is dropped unread when no thinking block is sent (GLM-5.1, 5.3, 5.3-Flash)
  if (openAIDialect === 'zai' && payload.thinking?.type !== 'disabled' && payload.messages.some(m => m.role === 'assistant' && m.reasoning_content))
    payload.thinking = { ...payload.thinking, clear_thinking: false };

  // [Baseten] an assistant message without reasoning (another model's, or one the user wrote) is a 400 on Beam unless this says so
  if (_isBasetenBeam(openAIDialect, model.id))
    payload.chat_template_kwargs = { ...payload.chat_template_kwargs, allow_missing_thinking: true };

  // [Alibaba, 2026-06-26] Qwen thinking control via 'enable_thinking' (binary). Verified on compatible-mode for qwen3.x + DashScope-hosted DeepSeek-V4/GLM-5.2.
  // Models exposing this use a `llmVndMiscEffort` spec with enumValues ['none','high'] -> Off/On (unset = Default = vendor default, usually on).
  // [Alibaba, 2026-08-14] DashScope-hosted DeepSeek also validates + honors 'reasoning_effort' (accepts low|medium|high|xhigh|max,
  // rejects minimal): live-probed the same 3 template tiers as DeepSeek-direct ({low} < {medium,high,xhigh} < {max}, via the hidden
  // preamble prompt-token fingerprint; flash-0731 collapses max onto high). We add it only for the beyond-binary values, so
  // binary-spec models (Qwen etc., enumValues ['none','high']) can never emit it; 'high' == thinking-on default, toggle suffices.
  if (reasoningEffort && openAIDialect === 'alibaba') {
    payload.enable_thinking = reasoningEffort !== 'none';
    if (reasoningEffort === 'low' || reasoningEffort === 'max')
      payload.reasoning_effort = reasoningEffort;
  }

  // [NVIDIA NIM, 2026-07-25] Two per-model reasoning mechanisms (NVIDIA rejects unknown top-level params, so we must be exact):
  // - gpt-oss: native `reasoning_effort`, strictly validated to low|medium|high (llmVndOaiEffort spec narrows the UI to these)
  // - other thinking models (Nemotron 3, etc.): binary toggle via vLLM `chat_template_kwargs` (llmVndMiscEffort ['none','high'];
  //   the `thinking` inner key is verified on Nemotron 3 and accepted as a no-op template kwarg elsewhere)
  if (reasoningEffort && openAIDialect === 'nvidianim') {
    if (model.id.startsWith('openai/gpt-oss')) {
      if (!['low', 'medium', 'high'].includes(reasoningEffort))
        throw new Error(`NVIDIA gpt-oss models only support reasoning effort low, medium, high, got '${reasoningEffort}'`);
      payload.reasoning_effort = reasoningEffort;
    } else
      payload.chat_template_kwargs = { thinking: reasoningEffort !== 'none' };
  }


  // [OpenAI, 2026-02-04] Verbosity control - official OpenAI parameter (low/medium/high, default: medium)
  if (model.vndOaiVerbosity) {
    // [OpenRouter, 2025-01-20] Also supported via OpenRouter for Anthropic Claude Opus 4.5, GPT-5 family
    payload.verbosity = model.vndOaiVerbosity;
  }

  // --- Tools ---

  // Allow/deny auto-adding hosted tools when custom tools are present
  const hasCustomTools = chatGenerate.tools?.some(t => t.type === 'function_call');
  const hasRestrictivePolicy = chatGenerate.toolsPolicy?.type === 'any' /* || chatGenerate.toolsPolicy?.type === 'function_call' - DISABLED 2026-07-17, see ToolsPolicy_schema */;
  const skipWebSearchDueToCustomTools = hasCustomTools && hasRestrictivePolicy;

  // [DeepSeek, 2026-07-31] Forced tool calls 400 while thinking is on ("Thinking mode does not support this
  // tool_choice", both v4 models), and thinking is the vendor default, so the default path fails outright. We disable
  // thinking rather than downgrade to 'auto': the callers that force a tool need a parseable call, not prose. Only
  // internal utility calls set a restrictive policy, so a user's own chat turn never loses reasoning here.
  if (openAIDialect === 'deepseek' && hasRestrictivePolicy) {
    payload.thinking = { type: 'disabled' };
    delete payload.reasoning_effort;
  }

  // Hosted tools
  // [OpenAI] Vendor-specific web search context and/or geolocation
  // NOTE: OpenAI doesn't support web search with minimal reasoning effort (see LLMParametersEditor for more details)
  const skipWebSearchDueToMinimalReasoning = reasoningEffort === 'minimal';
  if ((model.vndOaiWebSearchContext || model.userGeolocation) && !skipWebSearchDueToMinimalReasoning && !skipWebSearchDueToCustomTools) {
    payload.web_search_options = {};
    if (model.vndOaiWebSearchContext)
      payload.web_search_options.search_context_size = model.vndOaiWebSearchContext;
    if (model.userGeolocation)
      payload.web_search_options.user_location = {
        type: 'approximate',
        approximate: {
          ...model.userGeolocation,
        },
      };
  }


  // [OpenAI] Vendor-specific restore markdown, for newer o1 models
  const skipMarkdownDueToCustomTools = hasCustomTools && hasRestrictivePolicy;
  if (model.vndOaiRestoreMarkdown && !skipMarkdownDueToCustomTools)
    _fixVndOaiRestoreMarkdown_Inline(payload);


  // [OpenRouter, 2026-09-08] Web search and fetch as OpenRouter server tools, or the legacy 'web' plugin where the
  // client asked for it (endpoints without tool support). Wire facts: aix.wiretypes.openrouter.ts
  if (openAIDialect === 'openrouter') {
    const ortSearch = model.vndOrtWebSearch;
    if (ortSearch?.via === 'plugin')
      payload.plugins = [...(payload.plugins || []), { id: 'web' }];
    else if (!skipWebSearchDueToCustomTools) {
      const ortTools: NonNullable<TRequest['tools']> = [];

      if (ortSearch)
        ortTools.push({
          type: 'openrouter:web_search',
          parameters: {
            engine: ortSearch.engine,
            mode: ortSearch.mode,
            max_results: ortSearch.maxResults,
            max_uses: ortSearch.maxUses,
            max_total_results: ortSearch.maxTotalResults,
            search_context_size: ortSearch.contextSize,
            max_characters: ortSearch.maxCharacters,
          },
        });

      if (model.vndOrtWebFetch)
        ortTools.push({
          type: 'openrouter:web_fetch',
          parameters: {
            engine: model.vndOrtWebFetch.engine,
            max_uses: model.vndOrtWebFetch.maxUses,
            max_content_tokens: model.vndOrtWebFetch.maxContentTokens,
          },
        });

      if (ortTools.length) {
        payload.tools = [...(payload.tools || []), ...ortTools];
        if (model.vndOrtMaxToolCalls !== undefined)
          payload.max_tool_calls = model.vndOrtMaxToolCalls;
      }
    }
  }


  // [OpenRouter, 2026-07-11] Sticky client session id: WE mint this (OpenRouter does not issue session ids) and send it
  // purely for provider affinity - a stable per-context id sticky-routes to the same upstream provider, which is what
  // keeps prompt-cache hits alive: caches don't transfer across providers. The affinity id (conversationId/rayId/...) is
  // hashed to avoid shipping internal ids upstream; a 32-bit collision only means two contexts share affinity, harmless.
  if (openAIDialect === 'openrouter' && orSendStickyClientSessionId && sessionAffinityId)
    payload.session_id = 'bagi-' + aixFnv1aHex(sessionAffinityId);


  // [Moonshot] Kimi's $web_search builtin function. Unreachable, as no client sets vndMoonshotWebSearch, and refused upstream on every model
  //   (2026-12-21: 'builtin_function $web_search is no longer supported on /v1/chat/completions'): web search moved to the Responses API
  if (openAIDialect === 'moonshot' && model.vndMoonshotWebSearch === 'auto' && !skipWebSearchDueToCustomTools)
    payload.tools = [...(payload.tools || []), {
      type: 'builtin_function',
      function: {
        name: '$web_search',
      },
    }];

  // [Perplexity] Vendor-specific extensions for search models
  if (openAIDialect === 'perplexity') {
    // Reasoning effort (reuses OpenAI parameter)
    if (reasoningEffort) {
      if (reasoningEffort === 'none' || reasoningEffort === 'minimal' || reasoningEffort === 'xhigh' || reasoningEffort === 'max') // domain validation
        throw new Error(`Perplexity does not support '${reasoningEffort}' reasoning effort`);
      payload.reasoning_effort = reasoningEffort satisfies 'low' | 'medium' | 'high'; // TS narrowing of the 3 values supported by Perplexity
    }

    // Search mode (academic filter)
    if (model.vndPerplexitySearchMode && model.vndPerplexitySearchMode !== 'default') {
      payload.search_mode = model.vndPerplexitySearchMode;
    }

    // Date range filter
    if (model.vndPerplexityDateFilter && model.vndPerplexityDateFilter !== 'unfiltered') {
      const filter = _convertPerplexityDateFilter(model.vndPerplexityDateFilter);
      if (filter) payload.search_after_date_filter = filter;
    }
  }

  // [OpenRouter, 2025-11-11] Unified reasoning parameter - supports both token-based and effort-based control
  if (openAIDialect === 'openrouter') {

    // Anthropic via OpenRouter - incl: https://openrouter.ai/docs/guides/guides/model-migrations/claude-4-6-opus
    const isTunneledAnt = model.id.startsWith('anthropic/');
    const isTunneledGemini = model.id.startsWith('google/');
    if (isTunneledAnt) {
      // Effort -> OpenRouter verbosity -> Anthropic upstream output_config.effort
      // OR verbosity supports low/medium/high/xhigh/max (2026-04-16). 'none'/'minimal' are OpenAI-only.
      const antThinkingOff = model.vndAntThinkingBudget === null;
      let antEffort = model.reasoningEffort; // ?? model.vndAntEffort;
      if (antEffort) {
        if (antEffort === 'none' || antEffort === 'minimal') // domain validation
          throw new Error(`OpenRouter->Anthropic API does not support '${antEffort}' reasoning effort`);
        // [2026-09-23, probed via OR] Opus 5 with thinking off accepts effort <= 'high' only (xhigh/max -> upstream 400) - clamp
        if (antThinkingOff && (antEffort === 'xhigh' || antEffort === 'max'))
          antEffort = 'high';
        payload.verbosity = antEffort;
      }

      // Thinking budget -> OpenRouter reasoning
      // vndAntThinkingBudget's presence indicates a user preference:
      // - 'adaptive': adaptive thinking (4.6+) - reasoning enabled, no explicit budget
      // - a number: explicit token budget (1024-32000)
      // - null: thinking off - explicit `enabled: false`; omitting the field lets on-by-default models (Opus 5) think (probed 2026-09-23)
      // - undefined: no preference (field omitted, the model's default)
      if (model.vndAntThinkingBudget === 'adaptive') {
        payload.reasoning = { enabled: true };
        delete payload.temperature;
      } else if (typeof model.vndAntThinkingBudget === 'number') {
        payload.reasoning = { enabled: true, max_tokens: model.vndAntThinkingBudget };
        delete payload.temperature;
      } else if (antThinkingOff) {
        payload.reasoning = { enabled: false };
        // NOTE: with thinking disabled (null), we can still use temperature, so we don't delete it
        //       see the note on llms.parameters.ts: 'llmVndAntThinkingBudget'
      }
    }
    // Gemini via OpenRouter - budget-based (2.5) or level-based (3.0+)
    else if (isTunneledGemini) {
      if (model.vndGeminiThinkingBudget !== undefined) {
        payload.reasoning = { enabled: true, max_tokens: model.vndGeminiThinkingBudget };
      } else {
        const gemEffort = model.reasoningEffort; // ?? model.vndGeminiThinkingLevel;
        if (gemEffort) {
          if (gemEffort === 'none' || gemEffort === 'max') // domain validation
            throw new Error(`OpenRouter->Gemini API does not support '${gemEffort}' reasoning effort`);
          payload.reasoning = { enabled: true, effort: gemEffort };
        }
      }
    }
    // OpenAI-compatible (including deepseek, moonshotai, x-ai, z-ai) via OpenRouter - all effort levels are valid
    // [2026-07-11] 'max' throw removed: OR accepts reasoning.effort='max' since GPT-5.6 (probe-verified on
    // openai/gpt-5.6-*); models that can't honor it get OR's own per-model validation error, same as native
    else if (reasoningEffort) {
      payload.reasoning = { enabled: reasoningEffort !== 'none', effort: reasoningEffort };
    }

    // [2026-07-11] GPT-5.6+ reasoning mode (OR-documented): 'pro' on a base id makes OpenRouter reroute to the
    // matching '*-pro' model; orthogonal to effort (combos probe-verified incl pro+max)
    if (model.vndOaiReasoningMode)
      payload.reasoning = { ...payload.reasoning, mode: model.vndOaiReasoningMode };

    // FIX double-reasoning request - remove reasoning_effort after transferring it to reasoning (unless already set)
    if (payload.reasoning_effort) {
      // we don't know which one takes precedence, so we prioritize .reasoning (OpenRouter) even if .reasoning_effort (OpenAI) is present
      if (!payload.reasoning)
        payload.reasoning = { effort: payload.reasoning_effort };
      // Fix for `Only one of "reasoning" and "reasoning_effort" may be provided`
      delete payload.reasoning_effort;
    }

  }

  // [OpenAI, 2026-02-04] max_tokens is deprecated for all OpenAI models - use max_completion_tokens
  if (hotFixUseMaxCompletionTokens)
    payload = _fixUseMaxCompletionTokens(payload);

  // [OpenAI] o-family/reasoning models: remove temperature and top_p controls
  if (hotFixOpenAIOFamily)
    payload = _fixRemoveTemperatureAndTopP(payload);

  // [DeepSeek, 2026-07-31] thinking mode silently ignores temperature/top_p - drop them instead of sending inert
  // fields. After the tools block, which may have turned thinking off; when off they work normally and are kept.
  if (openAIDialect === 'deepseek' && payload.thinking?.type !== 'disabled')
    payload = _fixRemoveTemperatureAndTopP(payload);

  if (hotFixRemoveStreamOptions)
    payload = _fixRemoveStreamOptions(payload);


  // Preemptive error detection with server-side payload validation before sending it upstream
  const validated = OpenAIWire_API_Chat_Completions.Request_schema.safeParse(payload);
  if (!validated.success) {
    console.warn('[DEV] OpenAI: invalid chatCompletions payload. Error:', { valError: validated.error });
    throw new Error(`Invalid request for OpenAI-compatible models: ${z.prettifyError(validated.error)}`);
  }

  // if (hotFixUseDeprecatedFunctionCalls)
  //   validated.data = _fixUseDeprecatedFunctionCalls(validated.data);

  return validated.data;
}


function _fixAlternateUserAssistantRoles(chatMessages: TRequestMessages): TRequestMessages {

  // [Perplexity, 2025-06-23] HotFix: if there's only 1 message from the system, treat it as a user message
  if (chatMessages.length === 1 && chatMessages[0].role === 'system')
    return [{ ...chatMessages[0], role: 'user' }];

  // [Perplexity, 2025-06-23] HotFix: if an assistant message comes before the first user message, we prepend an empty user message
  const firstUserIndex = chatMessages.findIndex(message => message.role === 'user');
  const firstAssistantIndex = chatMessages.findIndex(message => message.role === 'assistant');
  if (firstAssistantIndex !== -1 && firstAssistantIndex < firstUserIndex)
    chatMessages.splice(firstAssistantIndex, 0, { role: 'user', content: [{ type: 'text', text: '' }] });

  return chatMessages.reduce((acc, historyItem) => {

    // treat intermediate system messages as user messages
    if (acc.length > 0 && historyItem.role === 'system') {
      historyItem = {
        ...historyItem,
        role: 'user',
      };
    }

    // If current item has the same role as the last, coalesce ONLY assistant/user.
    // Tool/system/developer must stay separate - tool messages each pair with a tool_call_id; merging corrupts the protocol.
    if (acc.length > 0) {
      const lastItem = acc[acc.length - 1];
      if (lastItem.role === historyItem.role) {
        if (lastItem.role === 'assistant') {
          // only coalesce plain-string contents; array (cache breakpoints) or null (tool-calls-only) forms stay separate
          if (typeof lastItem.content === 'string' && typeof historyItem.content === 'string') {
            lastItem.content += hotFixSquashTextSeparator + historyItem.content;
            return acc;
          }
        }
        if (lastItem.role === 'user') {
          lastItem.content = [
            ...(Array.isArray(lastItem.content) ? lastItem.content : [OpenAIWire_ContentParts.TextContentPart(lastItem.content)]),
            ...(Array.isArray(historyItem.content) ? historyItem.content : historyItem.content ? [OpenAIWire_ContentParts.TextContentPart(historyItem.content)] : []),
          ];
          return acc;
        }
        // fall through to push for tool/system/developer - each stays its own message
      }
    }

    // if it's not a case for concatenation, just push the current item to the accumulator
    acc.push(historyItem);
    return acc;
  }, [] as TRequestMessages);
}

/**
 * Anti-wedge: an assistant `tool_calls` entry with no `tool` message answering its id is a 400
 * ("An assistant message with 'tool_calls' must be followed by tool messages responding to each
 * tool_call_id") that rejects the whole request. The orphan lives in stored history (a run that
 * failed/aborted before the tool ran, or a tool no client processor claimed), so every later turn
 * replays it and gets the same 400 - the conversation is bricked until the message is deleted.
 *
 * Each call is answered once, by a tool message right after its assistant message, and every tool message answers a
 * call there. A result that exists further down, parted from its call by other content of the step (text after or
 * between the calls, an issue's text, an image), is moved up to its call; only a call with no result gets the stub
 * prescribed in kb/modules/AIX-stateless-roundtrip-retention.md (cat-1). A stub next to the real result would answer
 * the call twice and leave the real result with no call before it, itself a 400 on DeepSeek and Anthropic; for the same
 * reason a result whose call was never stored is not sent.
 * Also retro-heals conversations already poisoned in users' stores. No-op when well-formed.
 * The LAST message is skipped: a trailing tool call is the in-flight call of an agentic loop.
 */
function _fixPairInteriorToolCalls(chatMessages: TRequestMessages): void {
  for (let i = 0; i < chatMessages.length - 1; i++) {
    const message = chatMessages[i];
    if (message.role !== 'assistant' || !message.tool_calls?.length) continue;

    // the results are the run of 'tool' messages right after this assistant message
    const answeredIds = new Set<string>();
    let insertAt = i + 1;
    for (; insertAt < chatMessages.length; insertAt++) {
      const next = chatMessages[insertAt];
      if (next.role !== 'tool') break;
      answeredIds.add(next.tool_call_id);
    }

    for (const { id } of message.tool_calls) {
      if (answeredIds.has(id)) continue;
      answeredIds.add(id);

      // the real result, if it is in the next run of tool messages further down and no call in between reuses the id
      // (then the result is that call's): moved to the end of this run, in tool_calls order
      let resultAt = -1;
      for (let j = insertAt, inRun = false; j < chatMessages.length; j++) {
        const later = chatMessages[j];
        if (later.role === 'tool') {
          inRun = true;
          if (later.tool_call_id !== id) continue;
          resultAt = j;
          break;
        }
        if (inRun || (later.role === 'assistant' && later.tool_calls?.some(toolCall => toolCall.id === id))) break;
      }
      if (resultAt >= 0) {
        console.log(`[OpenAI] Moving a tool result up to its call (messages.${resultAt} -> ${insertAt})`);
        chatMessages.splice(insertAt++, 0, ...chatMessages.splice(resultAt, 1));
      } else {
        console.log(`[OpenAI] Pairing an orphan tool call with a placeholder tool message (messages.${i})`);
        chatMessages.splice(insertAt++, 0, OpenAIWire_Messages.ToolMessage(id, AIX_MISSING_TOOL_RESULT_TEXT));
      }
    }
  }

  // a tool message that answers no call of the assistant message before its run, or one already answered: not sent
  let unanswered: Set<string> | undefined;
  for (let i = 0; i < chatMessages.length; i++) {
    const message = chatMessages[i];
    if (message.role === 'assistant')
      unanswered = new Set(message.tool_calls?.map(toolCall => toolCall.id));
    else if (message.role !== 'tool')
      unanswered = undefined;
    else if (!unanswered?.delete(message.tool_call_id)) {
      console.log(`[OpenAI] Dropping a tool message with no call to answer (messages.${i})`);
      chatMessages.splice(i--, 1);
    }
  }
}

function _fixRemoveEmptyMessages(chatMessages: TRequestMessages): TRequestMessages {
  return chatMessages.filter(message => {
    // never drop protocol-bearing messages: tool_calls-only assistant messages have content:null,
    // and each tool message pairs with a tool_call_id - removing either side orphans the other ("tool_call_id ... is not found")
    if (message.role === 'assistant' && message.tool_calls?.length) return true;
    if (message.role === 'tool') return true;
    const c = message.content;
    if (c === null || c === '') return false;
    if (typeof c === 'string' && !c.trim()) return false; // whitespace-only (e.g. '\n\n' from Anthropic)
    if (Array.isArray(c) && c.every(part => part.type === 'text' && !part.text.trim())) return false; // all-empty text parts
    return true;
  });
}

/** [OpenAI, 2026-02-04] max_tokens fully deprecated - convert to max_completion_tokens for all OpenAI models */
function _fixUseMaxCompletionTokens(payload: TRequest): TRequest {
  const { max_tokens, ...rest } = payload;
  if (max_tokens)
    rest.max_completion_tokens = max_tokens;
  return rest;
}

/** [OpenAI] o-family and reasoning models don't support temperature/top_p controls */
function _fixRemoveTemperatureAndTopP(payload: TRequest): TRequest {
  const { temperature: _removeTemperature, top_p: _removeTopP, ...rest } = payload;
  return rest;
}

function _fixRemoveStreamOptions(payload: TRequest): TRequest {
  const { stream_options, parallel_tool_calls, ...rest } = payload;
  return rest;
}

function _fixVndOaiRestoreMarkdown_Inline(payload: TRequest) {

  // OpenAI - https://platform.openai.com/docs/guides/reasoning/advice-on-prompting#advice-on-prompting
  //
  // As of 2025-01-12, OpenAI states: << Markdown formatting: Starting with o1-2024-12-17,
  // o1 models in the API will avoid generating responses with markdown formatting.
  // To signal to the model when you do want markdown formatting in the response,
  // include the string Formatting re-enabled on the first line of your developer message. >>
  //
  // This function prepends "Formatting re-enabled" to the first user message, if not already present
  if (payload.messages?.length) {
    const firstMessage = payload.messages[0];
    const isDevOrSystem = firstMessage.role === 'developer' || firstMessage.role === 'system';

    // update the text of the developer message (string form only - the array form is OpenRouter-dialect-only, never o1Family)
    if (isDevOrSystem && typeof firstMessage.content === 'string' && firstMessage.content && !firstMessage.content.split('\n')[0].includes('Formatting re-enabled')) {
      firstMessage.content = 'Formatting re-enabled\n' + firstMessage.content;
    }
    // if the developer message is missing, add it altogether
    else if (!isDevOrSystem) {
      // prepend to the first user message
      payload.messages.unshift({ role: 'developer', content: 'Formatting re-enabled' });
    }
  }

}

/*function _fixUseDeprecatedFunctionCalls(payload: OpenaiWire_ChatCompletionRequest): OpenaiWire_ChatCompletionRequest {
  // Hack the request to rename the parameters - without checking or anything - real hack
  const { tools, tool_choice, ...rest } = payload;
  if (tools?.length)
    (rest as any).functions = tools.map(tool => {
      if (tool.type !== 'function')
        throw new Error('Unsupported tool type');
      return { ...tool.function };
    });
  if (tool_choice)
    (rest as any).function_call = tool_choice === 'none' ? 'none' : typeof tool_choice === 'object' ? { name: tool_choice.function.name } : 'auto';
  console.log('HACKED:', rest, tools, tool_choice);
  return rest;
}*/


function _isBasetenBeam(openAIDialect: OpenAIDialects, modelId: string): boolean {
  return openAIDialect === 'openai' && modelId === 'reflection/Beam-1.0';
}

function _toOpenAIMessages(openAIDialect: OpenAIDialects, modelId: string, systemMessage: AixMessages_SystemMessage | null, chatSequence: AixMessages_ChatMessage[], hotFixOpenAIo1Family: boolean): TRequestMessages {

  // [DeepSeek, 2026-04-24] V4 thinking-by-default - reasoning_content must round-trip on tool-call turns; payload is the 'ma' part's aText (unlike Gemini/OpenAI-Responses which carry opaque handles).
  const echoDeepseekReasoning = openAIDialect === 'deepseek';
  // [Z.ai] Preserved Thinking (https://docs.z.ai/guides/capabilities/thinking-mode): each step's reasoning_content goes back unmodified on the
  //   assistant message that follows it; which turns still carry reasoning is the app's content policy for reasoning (store-ai blockPolicies)
  // [Moonshot] the same on the K3 family, whose docs ask for it: without it the model loses its reasoning between tool steps. It bills as
  //   input, and is dropped unread when thinking is off. K2.6 drops it always
  // [Baseten] Beam 1.0 400s on an earlier assistant message without its reasoning
  const echoEveryReasoning = openAIDialect === 'zai'
    || (openAIDialect === 'moonshot' && /^(kimi-)?k3(?![^.-])/.test(modelId))
    || _isBasetenBeam(openAIDialect, modelId);

  // [OpenRouter, 2026-07-10] OR translates Anthropic-style ephemeral breakpoints for paid-cache-write
  // providers where breakpoints control caching (Anthropic, Qwen). The client strips the hints for models
  // without LLM_IF_ANT_PromptCaching (see clientHotFixGenerateRequest_StripCacheHints), so dialect is the
  // only gate needed here. Other OpenAI dialects self-cache (free writes) and ignore these hints.
  const emitCacheBreakpoints = openAIDialect === 'openrouter';

  // Transform the chat messages into OpenAI's format (an array of 'system', 'user', 'assistant', and 'tool' messages)
  const chatMessages: TRequestMessages = [];

  // Convert the system message - single-part stay as-is and multi-part (text or doc) are flattened to a string
  let msg0CacheBreakpoint = false;
  const msg0TextParts: OpenAIWire_ContentParts.TextContentPart[] = [];
  systemMessage?.parts.forEach((part) => {
    switch (part.pt) {
      case 'text':
        msg0TextParts.push(OpenAIWire_ContentParts.TextContentPart(part.text));
        break;

      case 'doc':
        msg0TextParts.push(aixDocPart_to_OpenAITextContent(part));
        break;

      case 'inline_image':
        // we have already removed image parts from the system message
        throw new Error('OpenAI ChatCompletions: images have to be in user messages, not in system message');

      case 'meta_cache_control':
        if (emitCacheBreakpoints)
          msg0CacheBreakpoint = true;
        break;

      default:
        const _exhaustiveCheck: never = part;
        throw new Error(`Unsupported part type in System message: ${(part as any).pt}`);
    }
  });

  // Add the system message
  if (msg0TextParts.length) {
    /**
     * Notes:
     * o1Family in this case is not o1-preview as it's sporting the Sys0ToUsr0 hotfix
     * o3-mini accepts both system and developer roles, and they seem to have the same effects
     */
    const systemText = aixTexts_to_OpenAIInstructionText(msg0TextParts.map(text => text.text));
    chatMessages.push(!msg0CacheBreakpoint
      ? { role: !hotFixOpenAIo1Family ? 'system' : 'developer', content: systemText }
      // single text part carrying the trailing cache breakpoint; never coincides with the o1Family developer role (OpenRouter dialect only)
      : { role: 'system', content: [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }] });
  }


  // Convert the messages
  let allowAppend = true;
  for (const aixMessage of chatSequence) {
    const { parts, role } = aixMessage;
    switch (role) {

      case 'user':
        for (const part of parts) {
          const currentMessage = chatMessages[chatMessages.length - 1];
          switch (part.pt) {

            case 'text':
              const textContentPart = OpenAIWire_ContentParts.TextContentPart(part.text);

              // Append to existing content[], or new message
              if (allowAppend && currentMessage?.role === 'user' && Array.isArray(currentMessage.content))
                currentMessage.content.push(textContentPart);
              else
                chatMessages.push({ role: 'user', content: hotFixPreferArrayUserContent ? [textContentPart] : textContentPart.text });
              allowAppend = true;
              break;

            case 'doc':
              const docContentPart = aixDocPart_to_OpenAITextContent(part);

              // Append to existing content[], or new message
              if (allowAppend && currentMessage?.role === 'user' && Array.isArray(currentMessage.content))
                currentMessage.content.push(docContentPart);
              else
                chatMessages.push({ role: 'user', content: hotFixPreferArrayUserContent ? [docContentPart] : docContentPart.text });
              allowAppend = true;
              break;

            case 'inline_image':
              // create a new OpenAIWire_ImageContentPart
              const { mimeType, base64 } = part;
              const base64DataUrl = `data:${mimeType};base64,${base64}`;
              const imageContentPart = OpenAIWire_ContentParts.ImageContentPart(base64DataUrl, hotFixForceImageContentPartOpenAIDetail);

              // Append to existing content[], or new message
              if (allowAppend && currentMessage?.role === 'user' && Array.isArray(currentMessage.content))
                currentMessage.content.push(imageContentPart);
              else
                chatMessages.push({ role: 'user', content: [imageContentPart] });
              allowAppend = true;
              break;

            case 'media_url':
              // URL-referenced video: OpenRouter has a native 'video_url' extension (provider-dependent:
              // YouTube only reaches AI-Studio-served Gemini) - all other dialects: honest text degradation
              const mediaRefContentPart = openAIDialect === 'openrouter'
                ? OpenAIWire_ContentParts.OpenRouter_VideoUrlContentPart(part.url)
                : OpenAIWire_ContentParts.TextContentPart(approxMediaUrlPart_To_String(part));
              if (allowAppend && currentMessage?.role === 'user' && Array.isArray(currentMessage.content))
                currentMessage.content.push(mediaRefContentPart);
              else
                chatMessages.push({ role: 'user', content: mediaRefContentPart.type === 'text' && !hotFixPreferArrayUserContent ? mediaRefContentPart.text : [mediaRefContentPart] });
              allowAppend = true;
              break;

            case 'meta_cache_control':
              if (emitCacheBreakpoints)
                _stampTrailingCacheBreakpoint(chatMessages);
              break;

            case 'meta_in_reference_to':
              chatMessages.push({
                role: !hotFixOpenAIo1Family ? 'system' : 'user', // NOTE: o1Family does not support system messages for this, we downcast to 'user'
                content: aixMetaRef_to_OpenAIText(part),
              });
              break;

            default:
              const _exhaustiveCheck: never = part;
              throw new Error(`Unsupported part type in User message: ${(part as any).pt}`);
          }
        }

        // If this message shall be flushed, disallow append once next
        allowAppend = !aixSpillShallFlush(aixMessage);
        break;

      case 'model':
        // Accumulate 'ma' reasoning text across this turn; DeepSeek: echoed below onto the assistant message if it carries tool_calls;
        // Z.ai, Kimi K3, Beam: attached to the next assistant message as it is built, then reset (a trailing reasoning with no message after it is not sent)
        let pendingReasoningText = '';
        const attachReasoning = () => {
          const m = chatMessages[chatMessages.length - 1];
          if (!echoEveryReasoning || !pendingReasoningText || m?.role !== 'assistant') return;
          m.reasoning_content = (m.reasoning_content ?? '') + pendingReasoningText;
          pendingReasoningText = '';
        };
        for (const part of parts) {
          const currentMessage = chatMessages[chatMessages.length - 1];
          switch (part.pt) {

            case 'text':
              // an empty text is not sent: as its own assistant message, after the tool calls of a turn, it would part
              // the calls from their results (chats stored with a trailing empty text: DeepSeek, OpenRouter)
              if (!part.text) break;
              // create a new OpenAIWire_AssistantMessage
              chatMessages.push({ role: 'assistant', content: part.text });
              attachReasoning();
              break;

            case 'inline_audio':
              // Implementation notes
              // - audio parts are not supported on the assistant side, but on the user side, so we
              //   create a user part instead

              // create a new OpenAI_AudioContentPart of type User
              const audioFormat = aixAudioPart_to_OpenAIAudioFormat(part);
              const audioBase64DataUrl = `data:${part.mimeType};base64,${part.base64}`;
              const audioContentPart = OpenAIWire_ContentParts.OpenAI_AudioContentPart(audioBase64DataUrl, audioFormat);

              // Append to existing content[], or new message
              if (currentMessage?.role === 'user' && Array.isArray(currentMessage.content))
                currentMessage.content.push(audioContentPart);
              else
                chatMessages.push({ role: 'user', content: [audioContentPart] });
              break;

            case 'inline_image':
              // Implementation notes
              // - image parts are not supported on the assistant side, but on the user side, so we
              //   create a user part instead
              // - we use the 'high' detail level for the image content part (how to expose to the user?)

              // create a new OpenAIWire_ImageContentPart of type User
              const imageBase64DataUrl = `data:${part.mimeType};base64,${part.base64}`;
              const imageContentPart = OpenAIWire_ContentParts.ImageContentPart(imageBase64DataUrl, hotFixForceImageContentPartOpenAIDetail);

              // Append to existing content[], or new message
              if (currentMessage?.role === 'user' && Array.isArray(currentMessage.content))
                currentMessage.content.push(imageContentPart);
              else
                chatMessages.push({ role: 'user', content: [imageContentPart] });
              break;

            case 'tool_invocation':
              // Implementation notes
              // - the assistant called the tool (this is the invocation params) without text beforehand
              // - we will append to an existing assistant message, if there's space for a tool invocation
              // - otherwise we'll add an assistant message with null message

              // create a new OpenAIWire_ToolCall (specialized to function)
              const invocation = part.invocation;
              let toolCallPart;
              switch (invocation.type) {
                case 'function_call':
                  toolCallPart = OpenAIWire_ContentParts.PredictedFunctionCall(aixOpenAICallId(part.id), invocation.name, invocation.args || '');
                  break;
                case 'code_execution':
                  // JSON object arguments, as in every adapter: raw code 400s behind OpenRouter on Anthropic ("Input should be an object")
                  toolCallPart = OpenAIWire_ContentParts.PredictedFunctionCall(aixOpenAICallId(part.id), 'execute_code' /* suboptimal */, JSON.stringify({ code: invocation.code || '' }));
                  break;
                default:
                  const _exhaustiveCheck: never = invocation;
                  throw new Error(`Unsupported tool call type in Model message: ${(part as any).pt}`);
              }

              // Append to existing content[], or new message
              if (currentMessage?.role === 'assistant') {
                if (!Array.isArray(currentMessage.tool_calls))
                  currentMessage.tool_calls = [toolCallPart];
                else
                  currentMessage.tool_calls.push(toolCallPart);
              } else
                chatMessages.push({ role: 'assistant', content: null, tool_calls: [toolCallPart] });
              attachReasoning();
              break;

            case 'ma':
              // [DeepSeek, Z.ai] accumulate reasoning text for the echo-back. Other dialects ignore 'ma' (reasoning continuity flows via _vnd opaque handles, not via this adapter).
              if ((echoDeepseekReasoning || echoEveryReasoning) && part.aType === 'reasoning' && part.aText)
                pendingReasoningText += part.aText;
              break;

            case 'tool_response':
              const toolErrorPrefix = part.error ? (typeof part.error === 'string' ? `[ERROR] ${part.error} - ` : '[ERROR] ') : '';
              if (part.response.type === 'function_call' || part.response.type === 'code_execution')
                chatMessages.push(OpenAIWire_Messages.ToolMessage(aixOpenAICallId(part.id), toolErrorPrefix + part.response.result));
              else
                throw new Error(`Unsupported tool response type in Model message: ${(part as any).pt}`);
              break;

            case 'meta_cache_control':
              if (emitCacheBreakpoints)
                _stampTrailingCacheBreakpoint(chatMessages);
              break;

            default:
              const _exhaustiveCheck: never = part;
              throw new Error(`Unsupported part type in Model message: ${(part as any).pt}`);
          }

        }

        // [DeepSeek] attach accumulated reasoning to this turn's assistant message only if it carries tool_calls; plain-text turns don't need the echo per docs.
        if (echoDeepseekReasoning && pendingReasoningText) {
          for (let i = chatMessages.length - 1; i >= 0; i--) {
            const m = chatMessages[i];
            if (m.role !== 'assistant') continue;
            if (m.tool_calls?.length)
              m.reasoning_content = pendingReasoningText;
            break; // stop at the most recent assistant message from this turn
          }
        }

        break;
    }
  }

  return chatMessages;
}

/**
 * [OpenRouter, 2026-07-10] Anthropic-style prompt caching: stamp an ephemeral breakpoint on the trailing
 * text part of the messages assembled so far. Text parts only (per OR docs - images can't carry breakpoints),
 * coercing string content to the array form, which is the only shape that can carry cache_control.
 *
 * Walks back across messages when the last one has no stampable text (image-only user messages,
 * tool-calls-only assistant messages, meta-ref system messages): prompt caching is prefix-based, so
 * stamping one block earlier still caches everything before it, which beats dropping the breakpoint.
 *
 * The walk ends at the system prompt, the first message: the only text before a system instruction's own images,
 * which spill to a first user message (aixSpillSystemToUser) and take the breakpoint that closed the instruction
 * with them. With no text at all the breakpoint is dropped: there is nothing to cache up to.
 */
function _stampTrailingCacheBreakpoint(chatMessages: TRequestMessages): void {

  for (let m = chatMessages.length - 1; m >= 0; m--) {
    const message = chatMessages[m];

    // user and assistant messages carry breakpoints, and a system message that opens the request: the system prompt
    // (skips tool results and the meta-ref system messages inside the conversation)
    if (message.role !== 'user' && message.role !== 'assistant' && !(m === 0 && message.role === 'system'))
      continue;

    // tool-calls-only assistant message: no content block to carry the breakpoint
    if (message.content === null)
      continue;

    const contentParts = typeof message.content === 'string' ? [OpenAIWire_ContentParts.TextContentPart(message.content)] : message.content;

    for (let i = contentParts.length - 1; i >= 0; i--) {
      const contentPart = contentParts[i];
      if (contentPart.type === 'text') {
        message.content = contentParts;
        contentPart.cache_control = { type: 'ephemeral' };
        return;
      }
    }
  }
}

/** Enforce the Anthropic 4-breakpoint API limit by un-stamping the earliest (prefix-redundant) breakpoints. */
function _capTrailingCacheBreakpoints(chatMessages: TRequestMessages, maxBreakpoints: number): void {
  const stampedParts: OpenAIWire_ContentParts.TextContentPart[] = [];
  for (const message of chatMessages)
    if ((message.role === 'system' || message.role === 'user' || message.role === 'assistant') && Array.isArray(message.content))
      for (const part of message.content)
        if (part.type === 'text' && part.cache_control)
          stampedParts.push(part);
  for (let i = 0; i < stampedParts.length - maxBreakpoints; i++)
    delete stampedParts[i].cache_control;
}

function _toOpenAITools(itds: AixTools_ToolDefinition[], strictToolInvocations: boolean): NonNullable<TRequest['tools']> {
  return itds.map(itd => {
    const itdType = itd.type;
    switch (itdType) {

      case 'function_call':
        const { name, description, input_schema } = itd.function_call;
        return {
          type: 'function',
          function: {
            name: name,
            description: description,
            parameters: {
              type: 'object',
              properties: input_schema?.properties ?? {},
              required: input_schema?.required,
              ...(strictToolInvocations ? { additionalProperties: false } : {}), // required for strict tool invocations
            },
            ...(strictToolInvocations ? { strict: true } : {}), // enable strict (grammar-constrained) tool invocation inputs
          },
        };

      case 'code_execution':
        throw new Error('Gemini code interpreter is not supported');

      default:
        // const _exhaustiveCheck: never = itdType;
        throw new Error(`OpenAI (classic API) unsupported tool: ${itdType}`);

    }
  });
}

function _toOpenAIToolChoice(itp: AixTools_ToolsPolicy, forcedAsAuto: boolean): NonNullable<TRequest['tool_choice']> {
  // NOTE: OpenAI has an additional policy 'none', which we don't have as it behaves like passing no tools at all.
  //       Passing no tools is mandated instead of 'none'.
  switch (itp.type) {
    case 'auto':
      return 'auto';
    case 'any':
      // 'auto' where the vendor rejects or mishandles a forced call; the system message then carries the steering hint (hotFixForcedToolsAsAuto)
      return forcedAsAuto ? 'auto' : 'required';
    // DISABLED 2026-07-17 - forced named tool, see ToolsPolicy_schema. [Moonshot] probe-verified: named tool_choice
    // 400s ("tool_choice 'specified' is incompatible with thinking enabled") on all thinking-mode Kimi requests -
    // always, on the K2.7-code/K3 always-thinking models (re-probed 2026-08-17).
    // case 'function_call':
    //   return { type: 'function' as const, function: { name: itp.function_call.name } };
  }
}


// Approximate conversions

export function aixAudioPart_to_OpenAIAudioFormat(part: AixParts_InlineAudioPart) {
  const audioMimeType = part.mimeType;
  switch (audioMimeType) {
    case 'audio/wav':
      return 'wav';
    case 'audio/mp3':
      return 'mp3';
    default:
      const _exhaustiveCheck: never = audioMimeType;
      throw new Error(`Unsupported inline audio format: ${audioMimeType}`);
  }
}

export function aixMetaRef_to_OpenAIText(irt: AixParts_MetaInReferenceToPart): string {
  // Get the item texts without roles
  const items = irt.referTo.map(r => r.mText);
  if (items.length === 0)
    return 'CONTEXT: The user provides no specific references.';

  const isShortItem = (text: string): boolean =>
    text.split('\n').length <= 3 && text.length <= 200;

  const formatItem = (text: string, index?: number): string => {
    if (isShortItem(text)) {
      const formatted = text.replace(/\n/g, ' ').replace(/\s+/g, ' ');
      return index !== undefined ? `${index + 1}. "${formatted}"` : `"${formatted}"`;
    }
    return `${index !== undefined ? `ITEM ${index + 1}:\n` : ''}---\n${text}\n---`;
  };

  // Formerly: `The user is referring to this in particular:\n{{ReplyToText}}`.replace('{{ReplyToText}}', part.replyTo);
  if (items.length === 1)
    return `CONTEXT: The user is referring to this in particular:\n${formatItem(items[0])}`;

  const allShort = items.every(isShortItem);
  return `CONTEXT: The user is referring to these ${items.length} in particular:\n\n${
    items.map((text, index) => formatItem(text, index)).join(allShort ? '\n' : '\n\n')}`;
}

export function aixDocPart_to_OpenAITextContent(part: AixParts_DocPart): OpenAIWire_ContentParts.TextContentPart {

  // Corner case, low probability: if the content is already enclosed in triple-backticks, return it as-is
  if (part.data.text.startsWith('```'))
    return OpenAIWire_ContentParts.TextContentPart(part.data.text);

  return OpenAIWire_ContentParts.TextContentPart(approxDocPart_To_String(part));
}

export function aixTexts_to_OpenAIInstructionText(texts: string[]): string {
  return texts.join(approxSystemMessageJoiner);
}

/** Longest tool call or item id OpenAI accepts, on Responses and Chat Completions alike (OpenRouter forwards it); longer 400s (2026-10-06) */
export const AIX_OPENAI_MAX_ID_LENGTH = 64;

/** A tool call id OpenAI accepts: the stored one when it fits, else a stable short one - a call and its result map to the same.
 * Only foreign ids are ever rewritten: vendors' own call ids fit (29-53 chars measured on OpenAI, Meta AI, Sakana, xAI, DeepSeek),
 * so same-vendor replay stays byte-exact. The long ones are xAI code cells (83 chars), replayed to xAI by its own adapter. */
export function aixOpenAICallId(id: string): string {
  return id.length > 0 && id.length <= AIX_OPENAI_MAX_ID_LENGTH ? id : 'aix_' + aixFnv1aHex(id);
}


// Vendor specific extensions

function _convertPerplexityDateFilter(filter: string): string {
  const now = new Date();
  switch (filter) {
    case '1m':
      return new Date(now.getFullYear(), now.getMonth() - 1, now.getDate()).toLocaleDateString('en-US');
    case '3m':
      return new Date(now.getFullYear(), now.getMonth() - 3, now.getDate()).toLocaleDateString('en-US');
    case '6m':
      return new Date(now.getFullYear(), now.getMonth() - 6, now.getDate()).toLocaleDateString('en-US');
    case '1y':
      return new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).toLocaleDateString('en-US');
    default:
      console.warn('[DEV] Perplexity date filter not recognized:', filter);
      return '';
  }
}

