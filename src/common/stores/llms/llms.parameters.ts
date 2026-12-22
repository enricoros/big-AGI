/**
 * Parameter Registry and Model Configuration
 *
 * This module provides a type-safe parameter management system for LLM models.
 * It handles parameter definitions, validation, and runtime values while
 * maintaining strict type safety throughout the application.
 *
 * Key concepts:
 * - ParameterRegistry: Defines all possible parameters and their constraints
 * - ParameterSpec: Model-specific parameter configurations
 * - ParameterValues: Runtime parameter values (initial and user overrides)
 *
 * @module llms
 */

import type { Immutable } from '~/common/types/immutable.types';

/**
 * Implicit common parameters a user can set: always supported by all models, not listed in parameterSpecs.
 * Must be preserved during model refresh operations - despite a refresh usually removing user-set values that are not in specs anymore.
 */
export const LLMImplicitParameterIds: readonly DModelParameterId[] = [
  'llmResponseTokens',
  'llmTemperature', // [2026-12-03, NoDefaultTemp]
];

/**
 * What an implicit parameter resolves to when neither the model nor the user sets it.
 * TODO: remove this, as in 2026 both Temperature and Response Tokens deafults are probably okay, no need to require a fallback
 */
export const LLMImplicitParametersRuntimeFallback = {
  // llmRef: '' // disabled: we know this can't have a fallback value in the registry
  llmResponseTokens: 8192,
  // llmTemperature: none, // [2026-12-03, NoDefaultTemp] when unset it is not sent, and the vendor's default applies
  // llmTopP: 1.0,
} as const satisfies DModelParameterValues;


/// Registry Entry Types (for compile-time validation)

type _ParameterRegistryEntry =
  | _IntegerParamDef
  | _FloatParamDef
  | _StringParamDef
  | _BooleanParamDef
  | _EnumParamDef;

interface _ParamDefBase<TSingleValue> {
  // UI data
  readonly label: string;
  readonly description: string;
  // Optionally write this value to the model's initialParameters, unless the Spec overrides it
  // or the parameter is already set (e.g. by the implicit fallbacks).
  readonly writeFactoryValue?: TSingleValue;
  // we could use this (but not yet) to display the 'actual' value that the upstream will use by not passing any value to this parameter (although this may be different per model)
  // readonly undefinedAs?: TSingleValue;
}

interface _IntegerParamDef extends _ParamDefBase<number | null> {
  readonly type: 'integer';
  readonly range?: readonly [number, number];
  readonly nullable?: { readonly meaning: string };
}

interface _FloatParamDef extends _ParamDefBase<number | null> {
  readonly type: 'float';
  readonly range?: readonly [number, number];
  readonly nullable?: { readonly meaning: string };
}

interface _StringParamDef extends _ParamDefBase<string> {
  readonly type: 'string';
}

interface _BooleanParamDef extends _ParamDefBase<boolean> {
  readonly type: 'boolean';
}

interface _EnumParamDef<V extends string = string> extends _ParamDefBase<NoInfer<V>> {
  readonly type: 'enum';
  readonly values: readonly V[];
  /** Per-value pricing multiplier, the rate on every model. When the parameter is set to a value listed here, model pricing is multiplied. A model's spec can layer its own rates over it (`enumOverlayXPrice`). */
  readonly enumXPrice?: { readonly [k in NoInfer<V>]?: number };
}

/** Zero-cost identity function - TS infers V from `values` only: NoInfer constrains fallback/initial. */
function _enumDef<const V extends string>(def: _EnumParamDef<V>): _EnumParamDef<V> {
  return def;
}


/// Registry

export const DModelParameterRegistry = {

  // -- Common 'implicit' parameters, available to all models --

  llmRef: {
    label: 'Model ID',
    type: 'string',
    description: 'Upstream model reference',
    // cannot be undefined, and cannot be changed by the user
  },

  llmResponseTokens: {
    label: 'Maximum Tokens',
    type: 'integer',
    description: 'Maximum length of generated text',
    nullable: {
      meaning: 'Explicitly avoid sending max_tokens to upstream API',
    },
    // due to implicit, when undefined we apply the runtime fallback
  },

  llmTemperature: {
    label: 'Temperature',
    type: 'float',
    description: 'Controls randomness in the output',
    range: [0.0, 2.0],
    // null is stored with LLM_IF_NoTemperature: the interface is what locks the control and drops a value from the request
    nullable: {
      meaning: 'The model takes no temperature: none is sent'
    },
    // implicit, with no runtime fallback: when undefined it is not sent, and the vendor's default applies
  },

  // -- Extended parameters, specific to certain models/vendors --

  llmTopP: {
    label: 'Top P',
    type: 'float',
    description: 'Nucleus sampling threshold',
    range: [0.0, 1.0],
    // when undefined is omitted from the requests (default)
  },

  /**
   * First introduced as a user-configurable parameter for the 'Verification' required by o3.
   * [2025-04-16] Adding parameter to disable streaming for o3, and possibly more models.
   *
   * [2026-01-21] OpenAI Responses API: Reasoning Summaries require organization verification.
   * Per OpenAI docs, both streaming AND reasoning summaries require org verification for GPT-5/5.1/5.2.
   *  - https://help.openai.com/en/articles/10362446-api-model-availability-by-usage-tier-and-verification-status
   *  - Rather than adding a separate param, we piggyback on llmForceNoStream
   */
  llmForceNoStream: {
    label: 'Disable Streaming',
    type: 'boolean',
    description: 'Disables streaming for this model',
    // undefined means streaming is not disabled
  },


  // -- 'Effort' unified semantic specialization --

  /**
   * Vendor-specific effort parameters. Each vendor has its own effort param with vendor-contextual
   * labels and descriptions. Models declare their subset via `enumValues` in parameterSpec.
   * All converge to the unified `effort` wire field in aix.client.ts.
   */
  llmVndAntEffort: _enumDef({
    label: 'Effort',
    type: 'enum',
    description: 'Controls reasoning depth. Works alongside thinking budget.',
    values: ['low', 'medium', 'high', 'xhigh', 'max'],
    // undefined means high effort (default)
  }),

  llmVndGemEffort: _enumDef({
    label: 'Thinking Level',
    type: 'enum',
    description: 'Controls internal reasoning depth. When unset, uses the model default.',
    values: ['minimal', 'low', 'medium', 'high', 'xhigh'],
    // undefined means the model's default level
  }),

  llmVndOaiEffort: _enumDef({
    label: 'Reasoning Effort',
    type: 'enum',
    description: 'Controls how much effort the model spends on reasoning.',
    values: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], // [2026-07-09, OpenAI] 'max' added with GPT-5.6
    // undefined means vendor default
  }),

  llmVndMiscEffort: _enumDef({
    label: 'Thinking',
    type: 'enum',
    description: 'Enable or disable extended thinking mode.',
    values: ['none', 'low', 'high', 'max'],
    // 'low' and 'max' exist on some models only (DeepSeek V4, Kimi K3, GLM-5.3, ...): each row restricts the levels via enumValues
    // undefined means vendor default (usually 'high', i.e. thinking enabled)
  }),


  // Anthropic-specific

  // REMOVED: llmVndAnt1MContext: boolean; it's GA and not used anymore. data at rest left untouched and fully bw/fw comp between servers and clients.

  llmVndAntCodeSandbox: _enumDef({
    label: 'Code Sandbox',
    type: 'enum',
    description: 'Run code in a server-side hosted-container sandbox (data analysis, files, charts). Skills and programmatic tool calls enable this automatically.',
    values: ['auto'],
    // undefined means off (the code_execution_20260120 tool is not added). Enum (not boolean) for future
    // extensibility, matching the other vendors' code-exec params (Gemini/xAI/OpenAI). UI renders as a toggle.
  }),

  llmVndAntInfSpeed: _enumDef({
    label: 'Fast Mode',
    type: 'enum',
    description: 'Accelerated inference (~2.5x faster output) at premium pricing. Preview access required.',
    // The wire always sends speed:'fast'; the value encodes the per-model PRICE TIER (the cost multiplier differs by model).
    // Each model exposes exactly one tier via its parameterSpec `enumValues`. 'fast' is the legacy alias (=6x) for params stored before tiers existed.
    values: ['fast_2x', 'fast_6x', 'fast'],
    enumXPrice: { fast_2x: 2, fast_6x: 6, fast: 6 },
    // undefined means standard speed (omitted from request)
  }),

  llmVndAntSkills: {
    label: 'Document Skills',
    type: 'string',
    description: 'Comma-separated skills (xlsx,pptx,pdf,docx)',
    writeFactoryValue: '', // empty string = disabled
    // undefined is not allowed, as the writeFactoryValue would ensure a non-undefined value
  },

  /**
   * Anthropic thinking mode, one integer parameter whose value has four meanings:
   *
   * - `undefined`: no preference, the `thinking` field is omitted and the model's own default applies
   *   (off on 4.x, on for every Claude 5).
   *
   * - `-1`: adaptive thinking (4.6+), sent as `thinking: {type: 'adaptive'}` - the model decides when and how much to reason,
   *         `llmVndAntEffort` sets the depth. Deliberately outside `range` so no slider can produce it:
   *         it is the `initialValue` on every adaptive model's spec, hidden on most, VISIBLE on Opus 5, Sonnet 5.5 and Haiku 5.5 where the editors
   *         render it as a Thinking switch (on = -1, off = null).
   *
   * - `null`: thinking off, sent as `thinking: {type: 'disabled'}`. Legal on 4.x, Sonnet 5, Opus 5 and Haiku 5.5 (the last two at effort <= high, the adapter clamps);
   *           sent as `{type: 'between_tools'}` on Sonnet 5.5 (no up-front thinking, effort <= high, clamped);
   *           rejected by Fable/Mythos 5.x, Opus 5.5 and 5.6 and Sonnet 5.6, where the adapter coerces it to adaptive.
   *
   * - `1024..65536`: a manual budget, sent as `thinking: {type: 'enabled', budget_tokens}` - 4.5 and earlier only.
   *                  4.7+ and every Claude 5 reject budgets, so the adapter coerces a number to adaptive there (a legacy
   *                  persisted value, or the Max override pushing the range top).
   *
   * - `writeFactoryValue` (16384): what a UI writes when the user turns manual thinking on without picking a budget.
   *
   * Side effect: any non-nullish value disables temperature (adaptive/extended thinking rejects it, also via OpenRouter),
   * so both parameter editors lock the temperature control while thinking is on.
   */
  llmVndAntThinkingBudget: {
    label: 'Thinking Budget',
    type: 'integer',
    description: 'Budget for extended thinking',
    range: [1024, 65536],
    writeFactoryValue: 16384,
    nullable: {
      meaning: 'Disable extended thinking',
    },
  },

  llmVndAntWebDynamic: { // applies to both web search and web fetch when enabled
    label: 'Dynamic Filtering',
    type: 'boolean',
    description: 'Use dynamic filtering for search/fetch - more accurate, reduces tokens (Opus/Sonnet 4.6+, not ZDR-eligible)',
    // undefined means false (standard versions)
  },

  llmVndAntWebFetch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Web Fetch',
    type: 'enum',
    description: 'Enable fetching content from web pages and PDFs',
    values: ['auto', 'off'],
    // undefined means off (same as 'off')
  }),

  llmVndAntWebFetchMaxUses: {
    label: 'Web Fetch Max Uses',
    type: 'integer',
    description: 'Maximum number of web page fetches per response',
    range: [1, 50],
    // undefined means default
  },

  llmVndAntWebSearch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Web Search',
    type: 'enum',
    description: 'Enable web search for real-time information',
    values: ['auto', 'off'],
    // undefined means off (same as 'off')
  }),

  llmVndAntWebSearchMaxUses: {
    label: 'Web Search Max Uses',
    type: 'integer',
    description: 'Maximum number of web searches per response',
    range: [1, 50],
    // undefined means default
  },

  // llmVndAntToolSearch: { // Not user set
  //   label: 'Tool Search',
  //   type: 'enum',
  //   description: 'Search algorithm for discovering tools on-demand (regex=pattern-based, bm25=natural language)',
  //   values: ['regex', 'bm25'],
  //   // undefined means off (tool search disabled)
  // },


  // Bedrock-specific

  llmVndBedrockAPI: _enumDef({
    label: 'Bedrock API',
    type: 'enum',
    description: 'Bedrock invocation API for this model',
    values: ['converse', 'invoke-anthropic', 'mantle', 'mantle-responses'],
    // undefined is not accepted when this parameter is used
  }),


  // DeepSeek-specific
  // The web tools of the Messages wire, on deepseek-flash: one parameter per tool - kb/modules/LLM-deepseek-messages.md

  llmVndDeepseekReadUrl: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Read URL',
    type: 'enum',
    description: 'Read the pages linked in the message',
    values: ['auto', 'off'],
    // undefined means off (same as 'off')
  }),

  llmVndDeepseekWebSearch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Web Search',
    type: 'enum',
    description: 'Search the web and cite sources; with thinking on, search, open pages and check over several steps',
    values: ['auto', 'off'],
    // undefined means off (same as 'off')
  }),


  // Gemini-specific

  llmVndGeminiAspectRatio: _enumDef({ // implies: LLM_IF_Outputs_Image
    label: 'Aspect Ratio',
    type: 'enum',
    description: 'Controls the aspect ratio of generated images',
    values: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'], // the API-wide set (2026-10-06); models narrow via enumValues
    // when undefined, the model decides the aspect ratio
  }),

  llmVndGeminiCodeExecution: _enumDef({
    label: 'Code Sandbox',
    type: 'enum',
    description: 'Enable automatic Python code generation and execution by the model',
    values: ['auto'],
    // undefined means off
  }),

  llmVndGeminiComputerUse: _enumDef({
    label: 'Computer Use Environment',
    type: 'enum',
    description: 'Environment type for Computer Use tool (required for Computer Use model)',
    values: ['browser'],
    // undefined means off
  }),

  llmVndGeminiGoogleSearch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Google Search',
    type: 'enum',
    description: 'Enable Google Search grounding with optional time filter',
    values: ['unfiltered', '1d', '1w', '1m', '6m', '1y'],
    // undefined means off
  }),

  llmVndGeminiImageSize: _enumDef({ // implies: LLM_IF_Outputs_Image - [Gemini, 2025-11-20] Nano Banana launch
    label: 'Image Size',
    type: 'enum',
    description: 'Controls the resolution of generated images',
    values: ['1K', '2K', '4K'],
    // when undefined, the model decides the image size
  }),

  llmVndGeminiMediaResolution: _enumDef({
    label: 'Media Resolution',
    type: 'enum',
    description: 'Controls vision processing quality for multimodal inputs. Higher resolution improves text reading and detail identification but increases token usage.',
    values: ['mr_high', 'mr_medium', 'mr_low'],
    // undefined: "If unspecified, the model uses optimal defaults based on the media type." (Images: high, PDFs: medium, Videos: low/medium (rec: high for OCR))
  }),

  llmVndGeminiThinkingBudget: {
    label: 'Thinking Budget',
    type: 'integer',
    description: 'Budget for extended thinking. 0 disables thinking. If not set, the model chooses automatically.',
    /**
     * can be overwritten, as gemini models seem to have different ranges which also does not include 0
     * - value = 0 disables thinking
     * - value = undefined means 'auto thinking budget'.
     */
    range: [0, 24576],
    // when undefined, the model chooses automatically
  },

  // Gemini Interactions API agent_config - per-agent knobs (Deep Research only today)
  llmVndGeminiAgentViz: _enumDef({
    label: 'Visualizations',
    type: 'enum',
    description: 'Charts and images in Deep Research reports. Disable for text-only output (helpful when merging multiple reports).',
    values: ['auto', 'off'],
    // undefined means upstream default ('auto'); we only forward when explicitly 'off'
  }),

  llmVndGeminiUrlContext: _enumDef({
    label: 'URL Context',
    type: 'enum',
    description: 'Read content from URLs independently of Google Search (up to 20 URLs, 34MB each)',
    values: ['auto'],
    // undefined means off
  }),


  // Moonshot-specific parameters

  llmVndMoonshotWebSearch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Web Search',
    type: 'enum',
    description: 'Enable Kimi\'s $web_search builtin function for real-time web search ($0.005 per search)',
    values: ['auto'],
    // undefined means off
  }),


  // OpenAI-specific

  llmVndOaiRestoreMarkdown: {
    label: 'Restore Markdown',
    type: 'boolean',
    description: 'Restore Markdown formatting in the output',
    // we used to have the writeFactoryValue to true, but we don't basically use/want this anymore
    // undefined means off
  },

  llmVndOaiPersistent: _enumDef({
    // [2026-12-11, OpenAI] Responses API reasoning.experimental.persistent.deadline (beta): a time budget in place of the effort level
    // (sending both 400s). Shown as the top entry of the effort picker. Its own parameter and not a value of llmVndOaiEffort:
    // that enum is shared by every OpenAI-compatible vendor, and a build without this parameter falls back to the stored effort.
    label: 'Persistent Reasoning',
    type: 'enum',
    description: 'Works and checks its results until done, for up to 24 hours per turn, in place of a reasoning effort. Only from the first message of a chat.',
    values: ['24h'],
    // undefined means off: the reasoning effort applies
  }),

  llmVndOaiReasoningMode: _enumDef({
    // [2026-07-09, OpenAI] GPT-5.6+ Responses API reasoning.mode - 'pro' replaces the standalone '-pro' models
    label: 'Reasoning Mode',
    type: 'enum',
    description: 'Pro mode performs additional model work for difficult tasks, billed at standard token rates',
    values: ['standard', 'pro'],
    // undefined means vendor default ('standard'); 'standard' stays a legal stored value but is no longer offered by the pickers
  }),

  llmVndOaiServiceTier: _enumDef({
    // [2026-09-03, OpenAI] request `service_tier`: 'flex' = slower, batch rates; 'fast' (formerly 'priority') = up to 2.5x faster, 2x rates.
    // [2026-09-29, OpenAI] 'ultrafast' = up to 6x faster, 6x rates; Responses only, on the models whose enumValues list it (400 elsewhere).
    // Multipliers apply to every token class after the cache discount; per-call tool fees are flat. The response echoes the tier
    // actually served ('default' on a downgrade), which the parser turns into the confirmed multiplier (metrics $xPrice).
    // Every model declares its tiers via parameterSpec `enumValues` - a spec without them would offer 'ultrafast'.
    label: 'Service Tier',
    type: 'enum',
    description: 'Flex: slower at half price. Fast: faster at double price. Ultrafast: fastest at 6x price. Downgrades bill at standard rates.',
    values: ['flex', 'fast', 'ultrafast'],
    enumXPrice: { flex: 0.5, fast: 2, ultrafast: 6 },
    // undefined means standard processing (omitted from the request)
  }),

  llmVndOaiVerbosity: _enumDef({
    label: 'Verbosity',
    type: 'enum',
    description: 'Controls response length and detail level',
    values: ['low', 'medium', 'high'],
    // undefined means model default
  }),

  llmVndOaiWebSearchContext: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Search Context Size',
    type: 'enum',
    description: 'Amount of context retrieved from the web',
    values: ['low', 'medium', 'high'],
    // undefined means *off* (no web search context provided)
  }),

  llmVndOaiWebSearchGeolocation: {
    // NOTE: for now this is a boolean to enable/disable using client-side geolocation, but
    // in the future we could have it a more complex object. Note that the payload that comes
    // back if of type AixAPI_Model.userGeolocation, which is the AIX Wire format for the
    // location payload.
    label: 'Add User Location (Geolocation API)',
    type: 'boolean',
    description: 'Approximate location for search results',
    // undefined means no geolocation data included in search requests
  },

  llmVndOaiImageGeneration: _enumDef({ // implies: LLM_IF_Outputs_Image
    label: 'Image Generation',
    type: 'enum',
    description: 'Image generation mode and quality',
    values: [
      'mq', // medium
      'hq', // high
      'max' // gpt-image-2.5 'max'
      // former values, now suppressed: 'hq_edit' /* precise input editing */, 'hq_png' /* uncompressed */
    ], // our values, not upstream's; legacy 'hq_edit'/'hq_png' are mapped to 'hq' at request time
    // undefined means no image generation
  }),

  llmVndOaiCodeInterpreter: _enumDef({
    label: 'Code Sandbox',
    type: 'enum',
    description: 'Python code execution ($0.03/container)',
    values: ['off', 'auto'],
    // undefined means off (same as 'off')
  }),


  // OpenRouter-specific
  // Web tools run by OpenRouter itself (aix.wiretypes.openrouter.ts); engine values mirror the wire enums, compile-time
  // checked in openrouter.webtools.ts

  llmVndOrtWebSearch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Web Search',
    type: 'enum',
    description: 'Web search run by OpenRouter; Auto picks native or Exa',
    values: [
      'auto', // original type to discriminate on/off
      'native', 'exa', 'parallel', 'firecrawl', 'perplexity', // [OpenRouter, 2026-09-08] added types for engine specialization
    ],
    // undefined means off; 'auto' is also the pre-2026-09-08 plain on-switch
  }),

  llmVndOrtWebFetch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Web Fetch',
    type: 'enum',
    description: 'Web fetch run by OpenRouter: the model reads pages by URL',
    values: ['auto', 'native', 'exa', 'openrouter', 'firecrawl', 'parallel'], // [OpenRouter, 2026-09-08] differentiated search vs fetch
    // undefined means off
  }),

  llmVndOrtWebToolsAdvanced: {
    label: 'Web Tools Options',
    type: 'string',
    description: 'Depth and limits for OpenRouter web search and fetch',
    // undefined means OpenRouter defaults; a JSON string, codec in openrouter.webtools.ts
  },


  // Perplexity-specific parameters

  llmVndPerplexityDateFilter: _enumDef({
    label: 'Date Range',
    type: 'enum',
    description: 'Filter results by publication date',
    values: ['unfiltered', '1m', '3m', '6m', '1y'],
    // undefined means unfiltered
  }),

  llmVndPerplexitySearchMode: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Search Mode',
    type: 'enum',
    description: 'Type of sources to search',
    values: ['default', 'academic'],
    // undefined means default
  }),


  // xAI-specific parameters

  llmVndXaiCodeExecution: _enumDef({
    label: 'Code Sandbox',
    type: 'enum',
    description: 'Enable server-side code execution by the model',
    values: ['off', 'auto'],
    // undefined means off (same as 'off')
  }),

  llmVndXaiSearchInterval: _enumDef({
    label: 'Search Interval', // "X Search only" for now, fw comp to web search
    type: 'enum',
    description: 'Search in this interval',
    values: ['unfiltered', '1d', '1w', '1m', '6m', '1y'],
    // undefined means unfiltered
  }),

  llmVndXaiWebSearch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'Web Search',
    type: 'enum',
    description: 'Enable web search for real-time information',
    values: ['off', 'auto'],
    // undefined means off (same as 'off')
  }),

  llmVndXaiXSearch: _enumDef({ // implies: LLM_IF_Tools_WebSearch
    label: 'X Search',
    type: 'enum',
    description: 'Enable X/Twitter search for social media content',
    values: ['off', 'auto'],
    // NOTE: disabling or this could be slow: writeFactoryValue: 'auto', // we default to 'auto' for our users, as they may expect "X search" out of the box
    // undefined means off (same as 'off')
  }),

  llmVndXaiXSearchHandles: {
    label: 'X Handles Filter',
    type: 'string',
    description: 'Filter X search to specific handles (comma-separated, e.g. @elonmusk, @xai)',
    // undefined means no filter (same as '')
  },

} as const satisfies Record<string, _ParameterRegistryEntry>;


/// Types

/** Stores runtime parameter values (initial and user overrides). */
export type DModelParameterValues = {
  [K in DModelParameterId]?: DModelParameterValue<K>;
};

export type DModelParameterId = keyof typeof DModelParameterRegistry;

/** Maps a parameter ID to its TypeScript value type (with nullable handling). */
export type DModelParameterValue<T extends DModelParameterId> =
  typeof DModelParameterRegistry[T] extends { nullable: object }
    ? _ParamTypeToBaseValue<T> | null
    : _ParamTypeToBaseValue<T>;


// helper: map parameter type to base TypeScript type (before nullable handling)
type _ParamTypeToBaseValue<T extends DModelParameterId> =
  typeof DModelParameterRegistry[T]['type'] extends 'integer' ? number :
    typeof DModelParameterRegistry[T]['type'] extends 'float' ? number :
      typeof DModelParameterRegistry[T]['type'] extends 'string' ? string :
        typeof DModelParameterRegistry[T]['type'] extends 'boolean' ? boolean :
          typeof DModelParameterRegistry[T]['type'] extends 'enum' ? _EnumValues<typeof DModelParameterRegistry[T]> :
            never;

type _EnumValues<T> = T extends { readonly type: 'enum'; readonly values: readonly (infer U)[] } ? U : never;


/**
 * Union of all possible model parameter specifications.
 */
export type DModelParameterSpecAny = {
  [K in DModelParameterId]: DModelParameterSpec<K>;
}[DModelParameterId];

/**
 * Model-specific parameter configuration
 * Defines which parameters a model supports and their per-model settings.
 *
 * Note: This is the client-side TypeScript definition that matches
 * ModelParameterSpec_schema in `llm.server.types.ts`.
 */
export interface DModelParameterSpec<T extends DModelParameterId> {
  paramId: T;
  required?: boolean;
  hidden?: boolean;
  initialValue?: DModelParameterValue<T>;
  // upstreamDefault?: DModelParameterValue<T>;
  /**
   * (optional, rare) Special: [min, max] range override for this parameter.
   * Used by llmVndGeminiThinkingBudget to allow different ranges for different models.
   */
  rangeOverride?: [number, number];
  /**
   * (optional) For enum params: restrict which values from the registry are allowed for this model.
   * The UI will only show these values. Analogous to rangeOverride for numeric params.
   * Example: llmVndOaiEffort registry has 6 values, but a specific model may only support ['low', 'medium', 'high'].
   */
  enumValues?: readonly DModelParameterValue<T>[];
  /**
   * (optional, rare) For enum params whose registry definition has an `enumXPrice` (the rate on every model): this
   * model's own rates for some values, layered over the definition's. Values not listed keep the definition's rate.
   * Example: OpenAI's `fast` is 2x on most models, `{ fast: 2.5 }` on GPT-5.5 (its `flex` stays at the definition's 0.5).
   */
  enumOverlayXPrice?: { readonly [value: string]: number };
}


/// Utility Functions

export function duplicateDModelParameterValues(values: Immutable<DModelParameterValues>): DModelParameterValues {
  // shallow clone is sufficient since values are primitives
  return { ...values };
}

export function applyModelParameterSpecsInitialValues(destValues: DModelParameterValues, modelParameterSpecs: DModelParameterSpecAny[], overwriteExisting: boolean = false): void {
  for (const parameterSpec of modelParameterSpecs) {
    const paramId = parameterSpec.paramId;

    // skip if already present (default)
    // NOTE: for the currently only caller, the destValues already has llmRef, llmResponseTokens, and a null llmTemperature when the model takes none
    if (!overwriteExisting && paramId in destValues)
      continue;

    // 1. (if present) apply the Spec instance's initialValue
    if (parameterSpec.initialValue !== undefined) {
      destValues[paramId] = parameterSpec.initialValue as DModelParameterValue<typeof paramId>;
      continue;
    }

    // 2. (if present) apply global Registry[paramId].writeFactoryValue
    const registryDef = DModelParameterRegistry[paramId];
    if (registryDef) {
      if ('writeFactoryValue' in registryDef && registryDef.writeFactoryValue !== undefined)
        destValues[paramId] = registryDef.writeFactoryValue as DModelParameterValue<typeof paramId>;
    } else
      console.warn(`applyModelParameterSpecsInitialValues: unknown parameter id '${paramId}'`);
  }
}


export function getAllModelParameterValues(initialParameters: undefined | DModelParameterValues, userParameters?: DModelParameterValues): DModelParameterValues {
  const values: DModelParameterValues = {
    ...LLMImplicitParametersRuntimeFallback,
    ...initialParameters,
    ...userParameters,
  };

  // LEGACY persisted values: the store drops unknown enum strings only when the service is re-listed, and keeps non-strings and persona/chat values; migrate here (feeds both the UI and the AIX request)
  const imageGeneration: unknown = values.llmVndOaiImageGeneration;
  if (imageGeneration === true) values.llmVndOaiImageGeneration = 'mq'; // pre-enum boolean
  else if (imageGeneration === 'hq_edit' || imageGeneration === 'hq_png') values.llmVndOaiImageGeneration = 'hq'; // dropped 2026-09-09: input_fidelity is rejected by gpt-image-2+, uncompressed PNG saving never landed

  return values;
}
