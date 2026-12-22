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
 * Open         Glimmer 30B -> Glimmer 1.5, Spark Open      open weights, not on the API: lookup rows for OpenRouter
 * Not chat     Voice Transcribe, Realtime Voice, Video, SAM: filtered by prefix
 * Gone         the Contributor tier (Spark 1.3 and 1.2), removed from the API on 2026-12-16
 *
 * 'max'        Wonder, Ember, Spark 1.3; Spark 1.1 and 1.2 400 on it. It does not select Muse Wonder Full, which is Muse Code only
 * Spark 1.3    audio understanding is degraded: 1.2 is the Spark for audio
 * Glimmer 1.5  distilled from Wonder (30B: from Spark); adds video input, a 1M context and the Spark Open chat format
 * </lineup> */

/* <upkeep>
 * sources    dev.meta.ai/docs/<page>.md, raw by curl, index dev.meta.ai/llms.txt: models.md for models, tiers, modalities and
 *            context; pricing-rate-limits.md for rates, the search surcharge and per-image prices; reasoning.md for the effort
 *            ladder; the capability pages (tool-calling, search-grounding, structured-output, image-generation, prompt-caching,
 *            ...) to diff with interfaces and parameters. Where the docs and the wire disagree, the wire wins
 * dates      none in the API, and no changelog (muse-code/changelog.md is the CLI's): the research.meta.ai/blog index,
 *            ai.meta.com/blog, Wikipedia's 'Muse Spark' (prose only); llm-stats.com and openrouter.ai/meta are fallbacks for
 *            dates and scores only. Web search only to find a post
 * schema     dev.meta.ai/docs/api-reference/responses/schemas.md, 240 KB: grep it. The request contract and the wire
 *            quirks: kb/modules/LLM-metaai-responses.md
 * keys       METAAI_API_KEY
 * list       /v1/models and /v1/models/{id}: id, object, owned_by, and `created` always 0 (no date and no order, whatever
 *            models.md says). No type or modality: check each id in models.md. A new non-chat family goes in
 *            _METAAI_NON_CHAT_PREFIXES, or is curated with its output interfaces
 * alive      POST /v1/responses with max_output_tokens 16 or more; an unknown id is 404 model_not_found
 * probe      an unknown top-level field 400s 'unknown parameter X', a nested one passes silently. A bad effort 400s with the
 *            server's enum, one the model lacks with the model's own list. Logprobs are out of reach while it reasons.
 *            Accepted and without effect: service_tier (its enum has an undocumented 'fast'), text.verbosity, an 'mcp' tool
 * hosted     code_interpreter runs on every chat model, free until 2027-01-15 and priced after. No row offers it: the app
 *            lacks what kb/modules/LLM-metaai-responses.md lists, and a row that offers it needs that price
 * remove     the oldest curated version of a line answers for OpenRouter's unversioned meta/muse-wonder and meta/muse-ember
 * followers  OpenRouter (llmOrtMetaLookup); hosts of the open weights: fireworksai, together, groq, baseten, nvidianim, ollama;
 *            names (dMessageUtils.tsx); the metaai row of _RSP_DIALECT_QUIRKS (openai.responsesCreate.ts) for the dialect
 * tools      aix-protocol-lab: capture metaai-responses <hello|reason|fc|search|code|interleave> [--model <id>] [--no-stream];
 *            llm-parameter-sweep: sweep.sh --dialect metaai --model-filter muse-spark, then /llms:verify-parameters metaai
 * traps      a '-contributor' id is the same model at lower rates, and Meta trains on its data: never a pick
 * </upkeep> */


// --- Meta Model ID inference (auto-derived from _knownMetaAIModels) ---
export type LlmsMetaAIModelId = typeof _knownMetaAIModels[number]['idPrefix'];


const _wireMetaAIModelItemSchema = z.object({
  id: z.string(), // only strictly required field
  object: z.string().nullish(),
  created: z.number().nullish(),
  owned_by: z.string().nullish(),
});


// Caching is automatic (prefix KV, no breakpoints) and writes are free: usage.input_tokens_details.cached_tokens bills at 'read'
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

// a request over 200K input tokens, cached included, bills at the second rates in full
const _ember10StandardPrice: ModelDescriptionSchema['chatPrice'] = {
  input: [{ upTo: 200000, price: 0.10 }, { upTo: null, price: 0.30 }],
  output: [{ upTo: 200000, price: 0.50 }, { upTo: null, price: 1.50 }],
  cache: { read: [{ upTo: 200000, price: 0.004 }, { upTo: null, price: 0.012 }] },
  tools: { webSearch: 2.5 },
};


// Effort: 'none' 400s on every model. No initialValue: omitted, Wonder and Ember run at 'max', Spark at 'high'. 'max' reasons
// beyond 'xhigh' at the same per-token price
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

// Wonder and Ember take the same requests as Spark. Responses: Chat Completions redacts reasoning_content for external keys.
// Vision: jpeg/png/gif/webp, data URLs, up to 50 images per request
const _sparkInterfaces: ModelDescriptionSchema['interfaces'] = [LLM_IF_OAI_Responses, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching];

// Spark and Wonder output: undocumented. 131072 is what Meta's agent configs advertise for Spark 1.3 (quickstart, coding-agents),
// assumed for Wonder; the server takes max_output_tokens up to 1M, so a probe cannot find the cap
const _SPARK_CONTEXT_WINDOW = 1048576;
const _SPARK_MAX_OUTPUT_TOKENS = 131072;

// Muse Image 1.0: no chatPrice, as $0.01 per image has no field. Takes text and reference images, returns one
// 'image_generation_call' item (base64 WebP) and an empty message. NoStream: it streams no item events. No Fn and no params:
// function and web_search tools 400; the image tool's reasoning_strength and size are not wired
const _museImageInterfaces: ModelDescriptionSchema['interfaces'] = [LLM_IF_OAI_Responses, LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_Outputs_Image, LLM_IF_Outputs_NoText, LLM_IF_HOTFIX_NoStream];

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
    hidden: true, // superseded by Spark 1.3, at the same price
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
    benchmark: { cbaElo: 1478 + 2 }, // a guess, over Ember 1.0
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
    hidden: true, // superseded by Ember 1.1, at a lower price
  },
  {
    idPrefix: 'muse-image-1.0',
    label: 'Muse Image 1.0',
    description: 'Meta\'s image generation model: generates and edits images from text and reference images, with built-in web and image search. Flat $0.01 per generated image. Non-streaming.',
    contextWindow: null, // undocumented for the image model (the text prompt is small by construction)
    interfaces: _museImageInterfaces,
    pubDate: '20260707', // the Spark 1.1 launch post dates it to the same week
  },
]);


// --- OpenRouter inheritance ---

const _ORT_META_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  // no LLM_IF_OAI_Responses: OpenRouter serves these over Chat Completions; no image output: OR lists no Muse Image
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
] as const);

// only the effort spec travels (the hosted web_search is a Responses-API construct; OR has its own)
const _ORT_META_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndOaiEffort',
] as const satisfies DModelParameterId[]);

// Open weights, kept out of _knownMetaAIModels so that the API mapper and the uncurated-id guesser never take them for siblings.
// All three always reason, from 'low' to 'xhigh': the template rejects 'none', 'minimal' and 'max' (the prompting page of Spark
// Open, the settings page of Glimmer). On OpenRouter both Glimmers 400 on 'none' ("Reasoning is mandatory") and take 'minimal'
// and 'max', outside the template's domain
const _openWeightInterfaces: ModelDescriptionSchema['interfaces'] = [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning];
const _openWeightParamSpecs: ModelDescriptionSchema['parameterSpecs'] = [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high', 'xhigh'] }];

// pubDate: Meta's announcement, also the date in OpenRouter's canonical slug (meta/muse-glimmer-1.5-20261218)
const _ortOpenWeightMetaModels: ReadonlyArray<Pick<KnownModel, 'idPrefix' | 'pubDate' | 'interfaces' | 'parameterSpecs'>> = [
  { idPrefix: 'muse-spark-open', pubDate: '20261015', interfaces: _openWeightInterfaces, parameterSpecs: _openWeightParamSpecs },
  { idPrefix: 'muse-glimmer-1.5', pubDate: '20261218', interfaces: _openWeightInterfaces, parameterSpecs: _openWeightParamSpecs },
  { idPrefix: 'muse-glimmer-30b', pubDate: '20260810', interfaces: _openWeightInterfaces, parameterSpecs: _openWeightParamSpecs },
];

/**
 * Lookup for OpenRouter: match an OR Meta model ID to a known hardcoded model (OR's `created` is the onboarding date and
 * api.meta.ai reports created: 0, so pubDate must come from here). OR lists 'meta/muse-spark-*', the unversioned
 * 'meta/muse-wonder' and 'meta/muse-ember', and the open weights (_ortOpenWeightMetaModels). An unversioned id is OR's launch
 * listing of the line (canonical slugs muse-wonder-20261012, muse-ember-20261109) and later versions get their own ids
 * ('meta/muse-ember-1.1'), so it resolves to the oldest curated version of the line.
 * @param orModelName - The model name after stripping 'meta/' (e.g. 'muse-spark-1.3')
 */
export function llmOrtMetaLookup(orModelName: string): OrtVendorLookupResult | undefined {
  const entry = _knownMetaAIModels.find(m => m.idPrefix === orModelName)
    ?? _ortOpenWeightMetaModels.find(m => m.idPrefix === orModelName)
    ?? (/^muse-[a-z]+$/.test(orModelName) ? _knownMetaAIModels.filter(m => m.idPrefix.startsWith(`${orModelName}-`)).pop() : undefined); // newest-first array: last = oldest
  if (!entry?.interfaces) return undefined;

  const interfaces = entry.interfaces.filter(i => _ORT_META_IF_ALLOWLIST.has(i));

  const parameterSpecs = entry.parameterSpecs
    ?.filter(spec => _ORT_META_PARAM_ALLOWLIST.has(spec.paramId))
    .map(spec => ({ ...spec }));

  return { pubDate: entry.pubDate, interfaces, parameterSpecs };
}


// ASR, live voice and video have their own protocols; SAM returns segmentation tokens. An image id needs its own row: Image 1
// works on Responses, Image 2 only on /images; never infer the route from a sibling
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
