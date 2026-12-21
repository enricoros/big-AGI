import * as z from 'zod/v4';

import { LLM_IF_HOTFIX_NoStream, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Responses, LLM_IF_OAI_Vision, LLM_IF_Outputs_Image, LLM_IF_Outputs_NoText } from '~/common/stores/llms/llms.types';

import { serverCapitalizeFirstLetter } from '~/server/wire';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters';

import type { ModelDescriptionSchema, OrtVendorLookupResult } from '../../llm.server.types';

import { fromManualMapping, type KnownModel, llmsDefineManualMappings, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * Wonder       1.0                                         preview
 * Spark        1.1 -> 1.2 -> 1.3
 * Ember        1.0 -> 1.1
 * Image        Muse Image 1.0                              over Responses; Muse Image 2 answers on /v1/images only, filtered
 * Open         Glimmer 30B, Spark Open                     open weights, not on the API: lookup rows for OpenRouter
 * Not chat     Voice Transcribe, Realtime Voice, Video, SAM: filtered by prefix
 * Gone         the Contributor tier (Spark 1.3 and 1.2), removed from the API on 2026-12-16
 *
 * Wonder, Spark, Ember   one 1M context. Effort 'none' 400s; omitted, it runs at 'max' on Wonder and Ember, 'high' on Spark
 * 'max'        Wonder, Ember, Spark 1.3; Spark 1.1 and 1.2 400 on it. It does not select Muse Wonder Full, which is Muse Code only
 * Spark 1.3    audio understanding is degraded: 1.2 is the Spark for audio
 * Ember        524,288 output, documented. 1.0 bills a request over 200K input at its long-context rates in full; 1.1 is flat
 * Image 1.0    streams no item events, and takes only the image_generation tool
 * </lineup> */

/* <upkeep>
 * sources    dev.meta.ai/docs/<page>.md, raw by curl, index dev.meta.ai/llms.txt: models.md for models, tiers, modalities and
 *            context; pricing-rate-limits.md for rates, the search surcharge and per-image prices; reasoning.md for the effort
 *            ladder; the capability pages (tool-calling, search-grounding, structured-output, image-generation, prompt-caching,
 *            ...) to diff with interfaces and parameters. Where the docs and the wire disagree, the wire wins
 * dates      none in the API, and no changelog (muse-code/changelog.md is the CLI's): the research.meta.ai/blog index,
 *            ai.meta.com/blog, Wikipedia's 'Muse Spark' (prose only); llm-stats.com and openrouter.ai/meta are fallbacks for
 *            dates and scores only. Web search only to find a post
 * schema     dev.meta.ai/docs/api-reference/responses/schemas.md, 5,300 lines: grep it. Contract: kb/modules/LLM-metaai-responses.md
 * keys       METAAI_API_KEY
 * list       /v1/models: id, object, owned_by, and `created` always 0 (no date and no order, whatever models.md says). No type
 *            or modality: check each id in models.md. A new non-chat family goes in _METAAI_NON_CHAT_PREFIXES, or is curated
 *            with its output interfaces
 * alive      POST /v1/responses with max_output_tokens 16 or more; an unknown id is 404 model_not_found
 * probe      an unknown top-level field 400s 'unknown parameter X', a nested one passes silently. A bad effort 400s with the
 *            server's enum, one the model lacks with the model's own list. Logprobs are out of reach while it reasons
 * remove     the oldest curated version of a line answers for OpenRouter's unversioned meta/muse-wonder and meta/muse-ember
 * followers  OpenRouter (llmOrtMetaLookup); hosts of the open weights: fireworksai, together, groq, baseten, nvidianim, ollama;
 *            names (dMessageUtils.tsx); the metaai row of _RSP_DIALECT_QUIRKS (openai.responsesCreate.ts) for the dialect
 * tools      aix-protocol-lab: capture metaai-responses <hello|reason|fc|search|interleave> [--model <id>] [--no-stream];
 *            llm-parameter-sweep: sweep.sh --dialect metaai --model-filter muse-spark, then /llms:verify-parameters metaai
 * traps      a '-contributor' id is the same model at lower rates, and Meta trains on its data: hidden, never a pick
 * </upkeep> */


// --- Meta Model ID inference (auto-derived from _knownMetaAIModels) ---
export type LlmsMetaAIModelId = typeof _knownMetaAIModels[number]['idPrefix'];


// [Meta AI] Models List API - https://api.meta.ai/v1/models (verified 2026-10-21). Every item is
// { id, object: 'model', created: 0, owned_by: 'meta' }: `created` is a constant 0 (no date and no
// ordering signal, contradicting dev.meta.ai/docs/models) and there is no type/modality field, so an
// image or transcription id is indistinguishable from a chat id. GET /v1/models/{id} returns the same
// four fields. All caps, pricing and pubDate therefore come from the manual mappings below.
const _wireMetaAIModelItemSchema = z.object({
  id: z.string(), // only strictly required field
  object: z.string().nullish(),
  created: z.number().nullish(),
  owned_by: z.string().nullish(),
});


// [Meta AI] Pricing, USD per 1M tokens - https://dev.meta.ai/docs/pricing-rate-limits (2026-12-14).
// Wonder, Spark and Ember 1.1 are flat ("no long-context premium"); all Standard Spark versions share one rate. Ember 1.0 bills
// a request over 200K input tokens (cached included) at its long-context rates in full. Caching is automatic (prefix KV, no
// breakpoints, no write charge): cached input bills at the reduced 'read' rate.
// Web search grounding: $2.50 / 1K queries on top of tokens.
const _wonderStandardPrice: ModelDescriptionSchema['chatPrice'] = {
  input: 4,
  output: 20,
  cache: { read: 0.20 },
  tools: { webSearch: 2.5 },
};

const _sparkStandardPrice: ModelDescriptionSchema['chatPrice'] = {
  input: 1.25,
  output: 4.25,
  cache: { read: 0.15 },
  tools: { webSearch: 2.5 },
};

const _ember11StandardPrice: ModelDescriptionSchema['chatPrice'] = {
  input: 0.07,
  output: 0.35,
  cache: { read: 0.002 },
  tools: { webSearch: 2.5 },
};

const _ember10StandardPrice: ModelDescriptionSchema['chatPrice'] = {
  input: [{ upTo: 200000, price: 0.10 }, { upTo: null, price: 0.30 }],
  output: [{ upTo: 200000, price: 0.50 }, { upTo: null, price: 1.50 }],
  cache: { read: [{ upTo: 200000, price: 0.004 }, { upTo: null, price: 0.012 }] },
  tools: { webSearch: 2.5 },
};

// [Meta AI] Contributor tier (Meta trains on prompts and completions): 'muse-spark-1.3-contributor' and '-1.2-contributor'
// are removed from the API on 2026-12-16 (pricing-rate-limits), so they are no longer curated; a listed '-contributor' id
// is guessed from its Standard sibling, hidden, with no price.


// Muse Spark parameters (Responses API, probed 2026-09-02 on all five Spark ids; effort re-probed 2026-10-21):
// - reasoning.effort: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'. 'none' parses but 400s on every Spark, Wonder and Ember
//   model ("not supported for model"). Omitted, Wonder and Ember run at 'max' and Spark at 'high' - left as the vendor
//   default (no initialValue).
// - 'max' (extended reasoning beyond 'xhigh', same per-token price): muse-wonder-1.0, muse-ember-1.1 and 1.0, muse-spark-1.3
//   (ember-1.1 probed 2026-12-14). Spark 1.1 and 1.2 400 on it. 'max' on Wonder does not select Muse Wonder Full, a Muse
//   Code-only variant (models.md).
// - web search: the OpenAI-shaped hosted 'web_search' tool, with search_context_size low|medium|high and an approximate
//   user_location (dev.meta.ai/docs/search-grounding); $2.50 / 1K queries on top of tokens. Responses API only.
const _sparkParamSpecs: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndOaiEffort', enumValues: ['minimal', 'low', 'medium', 'high', 'xhigh'] },
  { paramId: 'llmVndOaiWebSearchContext' },
  { paramId: 'llmVndOaiWebSearchGeolocation' },
];

const _maxEffortParamSpecs: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndOaiEffort', enumValues: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
  { paramId: 'llmVndOaiWebSearchContext' },
  { paramId: 'llmVndOaiWebSearchGeolocation' },
];

// Muse Spark interfaces. LLM_IF_OAI_Responses: every Meta model is driven via the Responses API (see chatGenerate.dispatch),
// the only Meta surface that carries reasoning across turns (Chat Completions redacts reasoning_content for external keys).
// Vision: image input (jpeg/png/gif/webp, data URLs, up to 50 per request). PDF, video and audio are accepted upstream
// too, but AIX has no native parts for them yet. Json: text.format json_schema / json_object verified. Prompt caching:
// automatic, reported in usage.input_tokens_details.cached_tokens.
// Muse Wonder and Muse Ember take the same requests on the same endpoints (models.md, muse-ember.md): parallel function
// calls, web search, json_schema, image input, and cached_tokens on a repeated prefix.
const _sparkInterfaces: ModelDescriptionSchema['interfaces'] = [LLM_IF_OAI_Responses, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching];

// All Spark versions, Wonder and Ember share one context window (dev.meta.ai/docs/models). The Spark and Wonder output cap is not documented by Meta:
// 131072 is what Meta's own agent configs advertise for Spark 1.3 (quickstart, coding-agents) and is assumed for Wonder, while
// the server accepted max_output_tokens up to 1M without a 400 (probed 2026-09-02) - an advertised figure, not an enforced
// ceiling. Reasoning tokens share it.
const _SPARK_CONTEXT_WINDOW = 1048576;
const _SPARK_MAX_OUTPUT_TOKENS = 131072;

// Muse Image 1.0 - image generation over the Responses API ($0.01 per generated image, flat; not modeled in chatPrice).
// Accepts text + reference images, returns one 'image_generation_call' item with base64 WebP and an empty message. The
// server streams no item events for it (response.created -> response.completed only, probed 2026-09-02), so it runs
// non-streaming: the NS parser reads the final output items. Accepts ONLY the image_generation tool (function/web_search
// tools 400), so no Fn interface and no params; the tool's reasoning_strength/size controls are not wired.
const _museImageInterfaces: ModelDescriptionSchema['interfaces'] = [LLM_IF_OAI_Responses, LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_Outputs_Image, LLM_IF_Outputs_NoText, LLM_IF_HOTFIX_NoStream];

// Release dates: 1.1 2026-07-09 (ai.meta.com/blog/introducing-muse-spark-meta-model-api, which also dates Muse Image to
// the same week - 07-07), 1.2 2026-08-05 (research.meta.ai/blog/introducing-muse-code-and-muse-spark-1-2), 1.3 2026-09-02
// (Meta research blog, Wikipedia 'Muse Spark' release table), Wonder 1.0 2026-10-12 (research.meta.ai/blog/muse-wonder,
// about.fb.com/news/2026/10/introducing-muse-wonder-models), Ember 1.0 2026-11-09 (research.meta.ai/blog/muse-ember), Ember 1.1
// 2026-12-08 (research.meta.ai/blog/muse-ember-1-1). The API exposes no dates (created: 0), so these are editorial.
//
// Array order = display order, newest first within a line (the uncurated-id guesser below relies on it).
const _knownMetaAIModels = llmsDefineManualMappings([
  {
    idPrefix: 'muse-wonder-1.0',
    label: 'Muse Wonder 1.0',
    description: 'Meta\'s most capable model (preview), for complex software engineering and long-horizon agentic work: multi-file changes, sub-agent delegation, parallel tool calls. Text, image, video, audio and PDF input. 1M context. Standard tier only.',
    contextWindow: _SPARK_CONTEXT_WINDOW,
    maxCompletionTokens: _SPARK_MAX_OUTPUT_TOKENS,
    interfaces: _sparkInterfaces,
    parameterSpecs: _maxEffortParamSpecs,
    chatPrice: _wonderStandardPrice,
    benchmark: { cbaElo: 1513 }, // Muse Wonder (Max)
    pubDate: '20261012',
  },
  {
    idPrefix: 'muse-spark-1.3',
    label: 'Muse Spark 1.3',
    description: 'Latest Muse Spark, Meta\'s reasoning model for high-volume and cost-sensitive work, tuned for agentic workflows (multi-step tool, browser and long-horizon tasks) with improved coding over 1.2. Text, image, video, PDF and audio input (audio understanding is degraded on 1.3). 1M context.',
    contextWindow: _SPARK_CONTEXT_WINDOW,
    maxCompletionTokens: _SPARK_MAX_OUTPUT_TOKENS,
    interfaces: _sparkInterfaces,
    parameterSpecs: _maxEffortParamSpecs,
    chatPrice: _sparkStandardPrice,
    benchmark: { cbaElo: 1497 }, // Muse Spark 1.3 (Max)
    pubDate: '20260902',
  },
  {
    idPrefix: 'muse-spark-1.2',
    label: 'Muse Spark 1.2',
    description: 'Previous Muse Spark version, and the Spark to use for audio input (1.3 audio understanding is degraded). Text, image, video, audio and PDF input. 1M context.',
    contextWindow: _SPARK_CONTEXT_WINDOW,
    maxCompletionTokens: _SPARK_MAX_OUTPUT_TOKENS,
    interfaces: _sparkInterfaces,
    parameterSpecs: _sparkParamSpecs,
    chatPrice: _sparkStandardPrice,
    benchmark: { cbaElo: 1494 }, // Muse Spark 1.2 (xHigh)
    pubDate: '20260805',
  },
  {
    idPrefix: 'muse-spark-1.1',
    label: 'Muse Spark 1.1',
    description: 'The original Muse Spark (July 2026), Meta\'s first frontier reasoning model on the Meta Model API. Text, image, video, audio and PDF input. 1M context.',
    contextWindow: _SPARK_CONTEXT_WINDOW,
    maxCompletionTokens: _SPARK_MAX_OUTPUT_TOKENS,
    interfaces: _sparkInterfaces,
    parameterSpecs: _sparkParamSpecs,
    chatPrice: _sparkStandardPrice,
    benchmark: { cbaElo: 1491 }, // Muse Spark 1.1
    pubDate: '20260709',
  },
  {
    idPrefix: 'muse-ember-1.1',
    label: 'Muse Ember 1.1',
    description: 'Meta\'s smallest and most efficient reasoning model, for high-volume repeated work: sub-agent tasks, tool calls, routing, extraction and long-document parsing. Better than 1.0 at agentic tasks, coding subtasks, and document and image understanding, at a lower price with no long-context premium. Text, image, video, audio and PDF input. 1M context. Standard tier only.',
    contextWindow: _SPARK_CONTEXT_WINDOW,
    maxCompletionTokens: 524288, // documented (muse-ember.md)
    interfaces: _sparkInterfaces,
    parameterSpecs: _maxEffortParamSpecs,
    chatPrice: _ember11StandardPrice,
    pubDate: '20261208',
  },
  {
    idPrefix: 'muse-ember-1.0',
    label: 'Muse Ember 1.0',
    description: 'The original Muse Ember, Meta\'s smallest and most efficient reasoning model, for high-volume repeated work. Text, image, video, audio and PDF input. 1M context. Higher rates above 200K input tokens. Standard tier only.',
    contextWindow: _SPARK_CONTEXT_WINDOW,
    maxCompletionTokens: 524288, // documented (muse-ember.md); the server accepts more
    interfaces: _sparkInterfaces,
    parameterSpecs: _maxEffortParamSpecs,
    chatPrice: _ember10StandardPrice,
    benchmark: { cbaElo: 1478 }, // Muse Ember (Max)
    pubDate: '20261109',
  },
  {
    idPrefix: 'muse-image-1.0',
    label: 'Muse Image 1.0',
    description: 'Meta\'s image generation model: generates and edits images from text and reference images, with built-in web and image search. Flat $0.01 per generated image. Non-streaming.',
    contextWindow: null, // undocumented for the image model (the text prompt is small by construction)
    interfaces: _museImageInterfaces,
    pubDate: '20260707',
  },
]);


// --- OpenRouter inheritance ---

const _ORT_META_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  // no LLM_IF_OAI_Responses: OpenRouter serves these over Chat Completions; no image output: OR lists the Spark family only
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
] as const);

// only the effort spec travels (the hosted web_search is a Responses-API construct; OR has its own)
const _ORT_META_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndOaiEffort',
] as const satisfies DModelParameterId[]);

// Open-weight Muse models: not on api.meta.ai, reached through OpenRouter's 'meta/' namespace. Kept out of _knownMetaAIModels
// so the API mapper and the uncurated-id guesser never treat them as API siblings.
const _ortOpenWeightMetaModels: ReadonlyArray<Pick<KnownModel, 'idPrefix' | 'pubDate' | 'interfaces' | 'parameterSpecs'>> = [
  {
    // Muse Spark Open: the open-weight Spark (816B MoE, 42B active), 1,048,576 context, text/image/audio/video in. Always
    // reasons: reasoning_effort low|medium|high|xhigh, default xhigh; 'none', 'minimal' and 'max' are rejected
    // (dev.meta.ai/docs/muse-spark-open/prompting). Recommended temperature 1.0 (.../muse-spark-open/settings).
    idPrefix: 'muse-spark-open',
    pubDate: '20261015', // OpenRouter canonical slug meta/muse-spark-open-20261015
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high', 'xhigh'] }],
  },
  {
    // Muse Glimmer: the open-weight 30B dense model distilled from Spark, text/image in, 128K default context. Always reasons:
    // reasoning_strength low|medium|high|xhigh, default high (dev.meta.ai/docs/muse-glimmer/prompting). On OpenRouter (2026-10-21)
    // 'none' 400s ("reasoning is mandatory"); 'minimal' and 'max' are accepted but outside the template's domain. Model-card
    // temperature 1.0.
    idPrefix: 'muse-glimmer-30b',
    pubDate: '20260810', // OpenRouter canonical slug meta/muse-glimmer-30b-20260810
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high', 'xhigh'] }],
  },
];

/**
 * Lookup for OpenRouter: match an OR Meta model ID to a known hardcoded model (OR's `created` is the onboarding date and
 * api.meta.ai reports created: 0, so pubDate must come from here). OR lists 'meta/muse-spark-*' (its '-contributor' ids no
 * longer match), the unversioned 'meta/muse-wonder' and 'meta/muse-ember', and the open-weight 'meta/muse-spark-open' and
 * 'meta/muse-glimmer-30b' (_ortOpenWeightMetaModels). An unversioned id is OR's launch listing of the line (canonical slugs
 * muse-wonder-20261012, muse-ember-20261109) and later versions get their own ids ('meta/muse-ember-1.1:free'), so it
 * resolves to the oldest curated Standard version of the line.
 * @param orModelName - The model name after stripping 'meta/' (e.g. 'muse-spark-1.3')
 */
export function llmOrtMetaLookup(orModelName: string): OrtVendorLookupResult | undefined {
  const entry = _knownMetaAIModels.find(m => m.idPrefix === orModelName)
    ?? _ortOpenWeightMetaModels.find(m => m.idPrefix === orModelName)
    ?? (/^muse-[a-z]+$/.test(orModelName) ? _knownMetaAIModels.filter(m => m.idPrefix.startsWith(`${orModelName}-`) && !m.idPrefix.endsWith(_METAAI_CONTRIBUTOR_SUFFIX)).pop() : undefined); // newest-first array: last = oldest
  if (!entry?.interfaces) return undefined;

  const interfaces = entry.interfaces.filter(i => _ORT_META_IF_ALLOWLIST.has(i));

  const parameterSpecs = entry.parameterSpecs
    ?.filter(spec => _ORT_META_PARAM_ALLOWLIST.has(spec.paramId))
    .map(spec => ({ ...spec }));

  return { pubDate: entry.pubDate, interfaces, parameterSpecs };
}


// The list mixes endpoints without a type field. ASR, live voice and video have their own protocols.
// SAM returns segmentation tokens. Image needs per-version opt-in: Image 1 works on Responses,
// Image 2 only on /images (verified 2026-12-17). Never infer that route from a sibling.
const _METAAI_NON_CHAT_PREFIXES = ['muse-voice-', 'muse-realtime-', 'muse-video-', 'sam-'];

const _METAAI_CONTRIBUTOR_SUFFIX = '-contributor';


// [Meta AI] Guessing uncurated ids. Ids are 'muse-<line>-<version>' plus an optional '-contributor' tier suffix (models.md),
// and within a line the context window, modalities, interfaces and params have held across versions (Spark 1.1-1.3), so a
// new version inherits them from its newest curated sibling of the same tier - still '[?]'-labeled until curated, but with a
// real context window, which also lets llm-registry-sync record it. Not inherited: price (per line - Wonder costs 3.2x Spark
// input - and a wrong price is worse than none) and pubDate. Contributor ids are always hidden: Meta trains on their data.
function _metaAIGuessSiblingIndex(modelId: string): number {
  const line = /^muse-[a-z]+-/.exec(modelId)?.[0];
  if (!line) return -1;
  const isContributor = modelId.endsWith(_METAAI_CONTRIBUTOR_SUFFIX);
  // array order is newest-first within a line: the first same-tier match is the newest sibling, else the newest of the line
  const sameTier = _knownMetaAIModels.findIndex(m => m.idPrefix.startsWith(line) && m.idPrefix.endsWith(_METAAI_CONTRIBUTOR_SUFFIX) === isContributor);
  return sameTier !== -1 ? sameTier : _knownMetaAIModels.findIndex(m => m.idPrefix.startsWith(line));
}

function _metaAIGuessModel(modelId: string): KnownModel {
  const isContributor = modelId.endsWith(_METAAI_CONTRIBUTOR_SUFFIX);
  const siblingIndex = _metaAIGuessSiblingIndex(modelId);
  const sibling = siblingIndex !== -1 ? _knownMetaAIModels[siblingIndex] : undefined;
  const tierNote = isContributor ? ' Contributor tier: Meta trains on your prompts and completions.' : '';

  // unknown line: the list API discloses no type/modality/context, so null contextWindow keeps it visible in-app but
  // holds it off the llm-registry-sync publication push
  if (!sibling)
    return {
      idPrefix: modelId,
      label: llmsLabelUncurated(_prettyModelId(modelId)),
      description: `New Meta arrival '${modelId}', not yet curated - capabilities and context window unverified.${tierNote}`,
      contextWindow: null,
      interfaces: [LLM_IF_OAI_Responses, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
      hidden: isContributor,
    };

  return {
    idPrefix: modelId,
    label: llmsLabelUncurated(_prettyModelId(modelId)),
    description: `New Meta arrival '${modelId}', not yet curated - context, capabilities and parameters assumed from ${sibling.idPrefix}; price unknown.${tierNote}`,
    contextWindow: sibling.contextWindow,
    maxCompletionTokens: sibling.maxCompletionTokens,
    interfaces: sibling.interfaces,
    parameterSpecs: sibling.parameterSpecs,
    hidden: isContributor,
  };
}


function _prettyModelId(id: string): string {
  // fallback labeler for unknown models, e.g. "muse-spark-1.4" => "Muse Spark 1.4", "muse-spark-1.4-contributor" => "Muse Spark 1.4 (Contributor)"
  const isContributor = id.endsWith(_METAAI_CONTRIBUTOR_SUFFIX);
  const pretty = (isContributor ? id.slice(0, -_METAAI_CONTRIBUTOR_SUFFIX.length) : id)
    .replaceAll(/[_-]/g, ' ')
    .split(' ')
    .map(serverCapitalizeFirstLetter)
    .join(' ')
    .trim();
  return isContributor ? `${pretty} (Contributor)` : pretty;
}


export function metaAIModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {

  // tolerant top-level unwrap: accept a plain array or `{ data: [...] }`, else fall back to []
  let rawItems: unknown[] = [];
  if (Array.isArray(wireModels))
    rawItems = wireModels;
  else if (wireModels && typeof wireModels === 'object' && Array.isArray((wireModels as { data?: unknown[] }).data))
    rawItems = (wireModels as { data: unknown[] }).data;

  const descriptions: ModelDescriptionSchema[] = [];

  for (const rawItem of rawItems) {
    // per-item safeParse: one bad entry never crashes the rest
    const { data: model, error } = _wireMetaAIModelItemSchema.safeParse(rawItem);
    if (error || !model?.id) {
      if (error) console.warn('[DEV] metaAI: skipping invalid model entry', z.prettifyError(error));
      continue;
    }

    if (_METAAI_NON_CHAT_PREFIXES.some(prefix => model.id.startsWith(prefix)))
      continue;
    if (model.id.startsWith('muse-image-') && !_knownMetaAIModels.some(m => model.id === m.idPrefix || model.id.startsWith(m.idPrefix + '-')))
      continue;

    // known models get full caps/pricing (a suffixed id of a curated version, e.g. a dated snapshot, prefix-matches it);
    // unknown ids are guessed from their line. An unknown Contributor id must not prefix-match its Standard twin
    // ('muse-wonder-1.0-contributor' -> 'muse-wonder-1.0'): it would inherit the Standard price and visibility.
    const isUnknownContributor = model.id.endsWith(_METAAI_CONTRIBUTOR_SUFFIX) && !_knownMetaAIModels.some(known => known.idPrefix === model.id);
    descriptions.push(fromManualMapping(isUnknownContributor ? [] : _knownMetaAIModels, model.id, undefined /* API `created` is a constant 0 */, undefined, _metaAIGuessModel(model.id)));
  }

  // sort into editorial display order (= _knownMetaAIModels array order; a suffixed id sorts at its curated base, a
  // guessed id just above its newest sibling, anything else last; ties by id) - the client preserves the service's list order
  const _rank = (id: string) => {
    const exact = _knownMetaAIModels.findIndex(known => id === known.idPrefix);
    if (exact !== -1) return exact;
    const prefix = id.endsWith(_METAAI_CONTRIBUTOR_SUFFIX) ? -1 : _knownMetaAIModels.findIndex(known => id.startsWith(known.idPrefix));
    if (prefix !== -1) return prefix;
    const sibling = _metaAIGuessSiblingIndex(id);
    return sibling === -1 ? _knownMetaAIModels.length : sibling - 0.5;
  };
  return descriptions.sort((a, b) => _rank(a.id) - _rank(b.id) || a.id.localeCompare(b.id));
}
