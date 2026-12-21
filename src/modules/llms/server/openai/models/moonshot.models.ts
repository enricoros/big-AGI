import * as z from 'zod/v4';

import { LLM_IF_NoTemperature, LLM_IF_HOTFIX_StripImages, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters';

import type { ModelDescriptionSchema, OrtVendorLookupResult } from '../../llm.server.types';
import { llmsDefineModels, fromManualMapping, KnownModel, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * Kimi         K2 0711 Preview -> K2 0905 Preview, K2 Thinking, K2.5, K2.6, K3 -> K3.1 Pro
 * Code         K2.7 Code
 * Highspeed    K2.7 Code Highspeed, K3.1 Pro Highspeed: twice the price
 * Kimi Code    K2.7 Code -> K2.8 Preview, in place on kimi-for-coding; K2.7 Coding Highspeed, K3, K3 256K, K3.1 Pro and Highspeed
 * Gone         K2 and K2.5: their ids 404, and OpenRouter still serves them
 *
 * Kimi Code    the catalog of 'sk-kimi-' keys, on api.kimi.com/coding: billed by subscription, no per-token prices
 * K3, K3.1 Pro on the platform, thinking 'disabled' zeroes the reasoning: keep Off, though the K3.1 docs, the K3 metadata
 *              (supports_thinking_type 'only') and the K3 OpenAPI schema deny it. Effort low/high/max is honored, unset is 'max'.
 *              Output defaults to 131K, configurable up to 1M. Cache writes bill at the input rate for the default 5-minute TTL;
 *              the 1-hour TTL, at 2x input, is never requested
 * K2.6, K2.7 Code  closed to new accounts on 2026-10-31, retire by the end of 2026-12
 * K2.7 Code    thinks always, without levels
 * K2.5 and up  images in, no temperature: K3 and K3.1 Pro reject any value but 1
 * K2.5, K2.6   thinking on or off
 * K2           text only: images are stripped
 * </lineup> */

/* <upkeep>
 * sources    platform.kimi.ai/docs/ (platform.moonshot.ai redirects): models.md for the list and retirements, pricing/chat.md,
 *            api/models-overview.md for the parameters of each model, api/chat.md, openapi.json for the request schema of each
 *            model, llms.txt for the index. Tables render empty in .md: curl -sL the page without .md and read the rows from
 *            its embedded payload (WebFetch drops them). platform-changelog.md is abandoned. Kimi Code:
 *            www.kimi.com/code/docs/en/kimi-code/models.html and its What's New page
 * keys       MOONSHOT_API_KEY; KIMICODE_API_KEY, an 'sk-kimi-' key, which openai.access.ts sends to api.kimi.com/coding
 * list       each host lists only its own catalog. Diff its flags with the rows: supports_image_in, supports_video_in,
 *            supports_reasoning, supports_dynamic_tools, supports_thinking_type, think_efforts or reasoning_efforts (with the
 *            default), context_length
 * alive      a retired id 404s
 * probe      validation runs before dispatch: invalid_request_error refuses a parameter, engine_overloaded_error accepts it (K3
 *            is often at capacity: back off and retry). reasoning_effort is not validated, bogus values pass: compare reasoning
 *            tokens instead
 * followers  OpenRouter (llmOrtMoonshotLookup); Auto picks; openai.chatCompletions.ts, which matches 'k3' and 'kimi-k3' for
 *            forced tools; Bedrock NO_TEMPERATURE_ID_PREFIXES; the pubDates of Fireworks, Alibaba, Together and Baseten
 * </upkeep> */


// --- Moonshot Model ID inference (auto-derived from _knownMoonshotModels) ---
export type LlmsMoonshotModelId = typeof _knownMoonshotModels[number]['idPrefix'];


const IF_K2 = [
  LLM_IF_HOTFIX_StripImages, // TEMPORARY HOTFIX - all these K2 models don't support images yet
  LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching,
  // LLM_IF_Tools_WebSearch // NOT YET
];
const IF_K2_REASON = [...IF_K2, LLM_IF_OAI_Reasoning];

const IF_K2_5 = [
  LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching,
  LLM_IF_OAI_Vision, // this is supported since 2.5
  LLM_IF_NoTemperature, // no temperature control
];
const IF_K2_7_CODE = [...IF_K2_5, LLM_IF_OAI_Reasoning]; // always-on thinking, cannot be disabled

const _PS_Reasoning: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
] as const;

const _PS_ReasoningEffort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
] as const;

const _PS_ReasoningEffortNoOff: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['low', 'high', 'max'] },
] as const;


/**
 * Moonshot AI (Kimi) models.
 * - models list: https://platform.kimi.ai/docs/models (was platform.moonshot.ai - now 301 redirect)
 * - pricing: https://platform.kimi.ai/docs/pricing/chat
 * - API docs: https://platform.kimi.ai/docs/api/chat + https://platform.kimi.ai/docs/api/models-overview (per-model parameter matrix)
 * - updated: 2026-11-17
 * - NOTE: K2 series discontinued on 2026-05-25, kimi-k2.5 on 2026-08-31 (calls 404); kept hidden as OpenRouter still serves them.
 * - NOTE: K2.6 and K2.7 Code close to new accounts on 2026-10-31 and retire by the end of 2026-12.
 * - NOTE: 'sk-kimi-' subscription keys list a separate 6-model catalog from api.kimi.com/coding (see the Kimi Code section below);
 *   the two catalogs never mix, as each endpoint only lists its own models.
 */
type _MoonshotModelDef = KnownModel & { pubDate: string };

const _knownMoonshotModels = llmsDefineModels<_MoonshotModelDef>()([

  // Kimi Code subscription models - only listed for 'sk-kimi-' keys via api.kimi.com/coding (probe-verified 2026-07-18).
  // Subscription-billed: no per-token pricing. All support image/video inputs (k3-256k: image only); prompt caching confirmed (cached_tokens in usage).
  {
    idPrefix: 'k3.1-pro',
    label: 'Kimi K3.1 Pro',
    pubDate: '20261023',
    description: 'Kimi K3.1 Pro on the Kimi Code subscription. Native multimodal, always-on thinking with adjustable effort. 1M context (Pro/Allegretto+ plans; 262K below).',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    interfaces: IF_K2_7_CODE,
    parameterSpecs: _PS_ReasoningEffortNoOff, // effort low/high/max (default 'high'); thinking off is rejected (HTTP 400)
    benchmark: { cbaElo: 1484 }, // same weights as kimi-k3.1-pro
  },
  {
    idPrefix: 'k3.1-pro-highspeed',
    label: 'Kimi K3.1 Pro Highspeed',
    pubDate: '20261023',
    description: 'High-speed K3.1 Pro on the Kimi Code subscription (Pro/Allegretto+ plans), ~2-3x faster at ~2x the quota. Native multimodal, always-on thinking with adjustable effort. 1M context.',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    interfaces: IF_K2_7_CODE,
    parameterSpecs: _PS_ReasoningEffortNoOff,
    benchmark: { cbaElo: 1484 - 1 }, // same weights as kimi-k3.1-pro-highspeed
  },
  {
    idPrefix: 'k3',
    label: 'Kimi K3', // API display_name: 'K3'
    pubDate: '20260716',
    description: 'Kimi K3 on the Kimi Code subscription. Native multimodal with adjustable thinking effort. 1M context (Pro/Allegretto+ plans; 262K below).',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    interfaces: IF_K2_7_CODE,
    // effort low/high/max (default 'high'); thinking off is served by K2.8 Preview (no thinking)
    parameterSpecs: _PS_ReasoningEffort,
    benchmark: { cbaElo: 1488 }, // same weights as kimi-k3
  },
  {
    idPrefix: 'k3-256k',
    label: 'Kimi K3 256K',
    pubDate: '20260716',
    description: 'Kimi K3 on the Kimi Code subscription, 256K-context version at about half the quota of k3. Image input (no video), adjustable thinking effort. 256K context.',
    contextWindow: 262144,
    maxCompletionTokens: 131072,
    interfaces: IF_K2_7_CODE,
    parameterSpecs: _PS_ReasoningEffort,
    benchmark: { cbaElo: 1488 }, // same weights as kimi-k3
  },
  {
    idPrefix: 'kimi-for-coding',
    label: 'Kimi K2.8 (Preview)', // upgraded in place from K2.7 Code on 2026-09-11
    pubDate: '20260911',
    description: 'K2.8 Preview on the Kimi Code subscription. Adjustable thinking effort, native multimodal. 1M context.',
    contextWindow: 1048576,
    maxCompletionTokens: 32768,
    interfaces: IF_K2_7_CODE,
    parameterSpecs: _PS_ReasoningEffort, // effort low/high/max (default 'max')
  },
  {
    idPrefix: 'kimi-for-coding-highspeed',
    label: 'Kimi K2.7 Coding Highspeed', // API display_name: 'K2.7 Coding Highspeed'
    pubDate: '20260612',
    description: 'High-speed K2.7 Code variant on the Kimi Code subscription (Pro/Allegretto+ plans). Always-on thinking, native multimodal. 256K context.',
    contextWindow: 262144,
    maxCompletionTokens: 32768,
    interfaces: IF_K2_7_CODE,
    benchmark: { cbaElo: 1461 + 1 }, // same weights as kimi-k2.7-code-highspeed
  },

  // Kimi K3.1 Pro - 1M-context flagship, K3 with scaled-up post-training (native multimodal, always-on thinking at 'max' effort)
  {
    idPrefix: 'kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro',
    pubDate: '20261023',
    description: 'Most capable flagship: K3 with scaled-up post-training, stronger coding, 3D creation and financial research. Native multimodal (text, image, video inputs), thinking on by default. 1M context.',
    contextWindow: 1048576,
    maxCompletionTokens: 131072, // API default; configurable up to 1M
    interfaces: IF_K2_7_CODE, // probe-verified 2026-10-23: temperature != 1 rejected, tool_choice 'required' and json_object accepted
    // effort honored (probed 2026-10-23: low/high/max 833/1207/3073 reasoning tokens, unset 2471 = max); thinking {type:'disabled'}
    // zeroes reasoning as on K3, though the docs say thinking cannot be turned off, so keep the Off level
    parameterSpecs: _PS_ReasoningEffort,
    chatPrice: { input: 2.00, output: 10.00, cache: { read: 0.20 } }, // cache write: default 5m TTL = input price; 1h TTL ($4) never requested
    benchmark: { cbaElo: 1484 }, // kimi-k3.1-pro-max
  },
  {
    idPrefix: 'kimi-k3.1-pro-highspeed',
    label: 'Kimi K3.1 Pro Highspeed',
    pubDate: '20261023',
    description: 'High-speed K3.1 Pro: same model at about 2-3x the output speed. Native multimodal (text, image, video inputs), thinking on by default. 1M context.',
    contextWindow: 1048576,
    maxCompletionTokens: 131072, // API default; configurable up to 1M
    interfaces: IF_K2_7_CODE,
    parameterSpecs: _PS_ReasoningEffort, // same constraints as kimi-k3.1-pro (probed 2026-10-23: thinking off zeroes reasoning, effort low < default)
    chatPrice: { input: 4.00, output: 20.00, cache: { read: 0.20 } }, // cache read as listed (same as K3.1 Pro, not 2x); 5m write = input, 1h TTL ($8) never requested
    benchmark: { cbaElo: 1484 - 1 }, // no highspeed row, assuming kimi-k3.1-pro-max - 1
  },

  // Kimi K3 - previous-generation 1M-context flagship (native multimodal, always-on thinking at 'max' effort)
  {
    idPrefix: 'kimi-k3',
    label: 'Kimi K3',
    pubDate: '20260716',
    description: 'Previous-generation flagship (2.8T parameters), native multimodal (text, image, video inputs) with thinking on by default. 1M context.',
    contextWindow: 1048576,
    maxCompletionTokens: 131072, // API default; configurable up to 1M
    interfaces: IF_K2_7_CODE, // same surface as K2.7-code: Vision, NoTemperature (probe-verified 2026-07-17: temperature != 1 rejected), always-on Reasoning
    // reasoning_effort low/high/max is now honored on this endpoint too (re-probed 2026-08-04: 20/87/83 reasoning tokens, vs 129
    // when unset) - it was silently ignored at K3 launch; thinking {type:'disabled'} still zeroes reasoning despite metadata
    // 'supports_thinking_type: only' and the OpenAPI K3 schema dropping `thinking`, so keep the Off level
    parameterSpecs: _PS_ReasoningEffort,
    chatPrice: { input: 3.00, output: 15.00, cache: { read: 0.30 } }, // cache write: default 5m TTL = input price; 1h TTL ($6) never requested
    benchmark: { cbaElo: 1488 }, // kimi-k3-max
  },

  // Kimi K2.7-code Series - Code-focused flagship (native multimodal, always-on thinking)
  {
    idPrefix: 'kimi-k2.7-code',
    label: 'Kimi K2.7 Code',
    pubDate: '20260612',
    description: 'Code-focused multimodal model (text, image, video inputs) with always-on thinking. ~180 tok/s output (up to 260 in short contexts for highspeed). 256K context.',
    contextWindow: 262144,
    maxCompletionTokens: 32768,
    interfaces: IF_K2_7_CODE,
    // no _PS_Reasoning - thinking is always on (cannot be disabled)
    chatPrice: { input: 0.95, output: 4.00, cache: { read: 0.19 } },
    benchmark: { cbaElo: 1461 + 2 } // not available yet, assuming kimi-k2.6 + 2
  },
  {
    idPrefix: 'kimi-k2.7-code-highspeed',
    label: 'Kimi K2.7 Code Highspeed',
    pubDate: '20260612',
    description: 'High-speed code variant with ~180 tok/s output (up to 260 in short contexts). Native multimodal with always-on thinking. 256K context.',
    contextWindow: 262144,
    maxCompletionTokens: 32768,
    interfaces: IF_K2_7_CODE,
    chatPrice: { input: 1.90, output: 8.00, cache: { read: 0.38 } },
    benchmark: { cbaElo: 1461 + 1 } // not available yet, assuming kimi-k2.6 + 1
  },

  // Kimi K2.6 Series - General-purpose flagship (native multimodal, thinking + non-thinking)
  {
    idPrefix: 'kimi-k2.6',
    label: 'Kimi K2.6',
    pubDate: '20260420',
    description: 'Native multimodal flagship (text, image, video inputs) with thinking and non-thinking modes. Stronger long-form coding, improved instruction compliance and self-correction. 256K context.',
    contextWindow: 262144,
    maxCompletionTokens: 32768,
    interfaces: IF_K2_5,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 0.95, output: 4.00, cache: { read: 0.16 } },
    benchmark: { cbaElo: 1461 } // kimi-k2.6
  },

  // Kimi K2.5 Series - retired on 2026-08-31, removed from API (calls 404); kept hidden for fallback
  {
    hidden: true,
    idPrefix: 'kimi-k2.5',
    label: 'Kimi K2.5',
    pubDate: '20260127',
    description: 'Retired on 2026-08-31. Supported vision (images/videos), thinking mode, and Agent tasks. 256K context.',
    contextWindow: 262144,
    maxCompletionTokens: 32768,
    interfaces: IF_K2_5,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 0.60, output: 3.00, cache: { read: 0.10 } },
    benchmark: { cbaElo: 1450 }, // kimi-k2.5-thinking
  },

  // Kimi K2 Series - discontinued on 2026-05-25, removed from API

  // Thinking
  {
    hidden: true,
    idPrefix: 'kimi-k2-thinking',
    label: 'Kimi K2 Thinking',
    pubDate: '20251106',
    description: 'Discontinued. Advanced reasoning model with multi-step thinking and tool calling. 256K context.',
    contextWindow: 262144,
    maxCompletionTokens: 65536,
    interfaces: IF_K2_REASON,
    // parameterSpecs: [{ paramId: 'llmVndMoonshotWebSearch' }],
    chatPrice: { input: 0.60, output: 2.50, cache: { read: 0.15 } },
    benchmark: { cbaElo: 1418 + 2 }, // UNKNOWN +2 over 0905, to be at the top here
  },

  // K2
  {
    hidden: true,
    idPrefix: 'kimi-k2-0905-preview',
    label: 'Kimi K2 0905 (Preview)',
    pubDate: '20250905',
    description: 'Discontinued. MoE model (1T total, 32B active) with 256K context.',
    contextWindow: 262144,
    maxCompletionTokens: 32768,
    interfaces: IF_K2,
    // parameterSpecs: [{ paramId: 'llmVndMoonshotWebSearch' }],
    chatPrice: { input: 0.60, output: 2.50, cache: { read: 0.15 } },
    isPreview: true,
    benchmark: { cbaElo: 1418 }, // kimi-k2-0905-preview
  },
  {
    hidden: true,
    idPrefix: 'kimi-k2-0711-preview',
    label: 'Kimi K2 0711 (Preview)',
    pubDate: '20250711',
    description: 'Earlier preview variant with 128K context. Superseded by 0905 version.',
    contextWindow: 131072,
    maxCompletionTokens: 16384,
    interfaces: IF_K2,
    // parameterSpecs: [{ paramId: 'llmVndMoonshotWebSearch' }],
    chatPrice: { input: 0.60, output: 2.50, cache: { read: 0.15 } },
    isPreview: true,
    benchmark: { cbaElo: 1418 }, // kimi-k2-0711-preview
  },

]);


// Excluded models: aliases, embeddings, and unknown variants
const _excludedMoonshotModels = [
  'kimi-latest',
  'kimi-thinking-preview',
  'moonshot-v1-auto',
  'moonshot-v1-vision',
] as const;

export function moonshotModelFilter(model: { id: string }): boolean {
  // Filter out excluded models
  return !_excludedMoonshotModels.some(excluded => model.id === excluded);
}

const _wireMoonshotModelsListOutputSchema = z.object({
  id: z.string(),
  object: z.literal('model'),
  created: z.number().optional(),
  owned_by: z.string().optional(),
  context_length: z.number().optional(),
  // permission, root, parent fields are present but not used
});

export function moonshotModelToModelDescription(_model: unknown): ModelDescriptionSchema {
  const model = _wireMoonshotModelsListOutputSchema.parse(_model);

  // warn if the context window or other details differ from known mappings
  const knownModel = _knownMoonshotModels.find(base => model.id.startsWith(base.idPrefix));
  if (!knownModel)
    console.log(`moonshot.models: unknown model ${model.id}`, model);

  // NOTE: 'created' is passed for the indexed/created field but is deliberately NOT used as a pubDate
  // fallback for the "new" badge (unlike Groq/OpenAI/the aggregators): Moonshot's API returns a single
  // constant 'created' for ALL models (re-verified 2026-06-26: 11 models all share one ~fetch-time value), so it
  // can't tell new from old - a fallback would false-badge the entire catalog as "new". Known models
  // still get their real editorial pubDate via _knownMoonshotModels.
  const description = fromManualMapping(_knownMoonshotModels, model.id, model.created, undefined, {
    // NOTE: default: let us know if any of these show up
    idPrefix: model.id,
    label: llmsLabelUncurated(model.id.replaceAll(/[_-]/g, ' ')),
    description: 'New Moonshot arrival, not yet curated - capabilities unverified.',
    contextWindow: model.context_length || null, // API value when present; null (not a guess) otherwise
    // optimistic capability leeway for 0-day arrivals; rein in when cataloged
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching],
    hidden: model.id.startsWith('moonshot-'), // hide older
  });

  // warn if API-reported context_length differs from our known mapping
  if (knownModel && model.context_length && model.context_length !== description.contextWindow)
    console.warn(`moonshot.models: context_length mismatch for ${model.id}: API reports ${model.context_length}, we have ${description.contextWindow}`);

  return description;
}

// --- OpenRouter inheritance ---

const _ORT_MOONSHOT_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
] as const);

// only the thinking spec travels (StripImages/NoTemperature are native-endpoint quirks, $web_search is Moonshot-direct only)
const _ORT_MOONSHOT_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndMiscEffort',
] as const satisfies DModelParameterId[]);

/**
 * Lookup for OpenRouter: match an OR Moonshot model ID to a known hardcoded Kimi model.
 * @param orModelName - The model name after stripping 'moonshotai/' (e.g. 'kimi-k3'; '~moonshotai/kimi-latest' arrives as its alias_target)
 */
export function llmOrtMoonshotLookup(orModelName: string): OrtVendorLookupResult | undefined {

  // OR drops the '-preview' suffix on the K2 ids
  const ortMoonshotRefMap: Record<string, string> = {
    'kimi-k2-0905': 'kimi-k2-0905-preview',
    'kimi-k2': 'kimi-k2-0711-preview',
  };
  const entry = _knownMoonshotModels.find(m => m.idPrefix === (ortMoonshotRefMap[orModelName] ?? orModelName));
  if (!entry?.interfaces) return undefined;

  const interfaces = entry.interfaces.filter(i => _ORT_MOONSHOT_IF_ALLOWLIST.has(i));

  // K3 through OR: reasoning.enabled=false is accepted but ignored (probed 2026-08-17), so 'Off' would lie - drop it
  const dropOffLevel = entry.idPrefix === 'kimi-k3';

  const parameterSpecs = entry.parameterSpecs
    ?.filter(spec => _ORT_MOONSHOT_PARAM_ALLOWLIST.has(spec.paramId))
    .map(spec =>
      (dropOffLevel && spec.enumValues?.includes('none')) ? { ...spec, enumValues: spec.enumValues.filter(v => v !== 'none') }
        : { ...spec },
    );

  return { pubDate: entry.pubDate, interfaces, parameterSpecs };
}


export function moonshotModelSortFn(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  // sort hidden at the end
  if (a.hidden && !b.hidden) return 1;
  if (!a.hidden && b.hidden) return -1;

  // sort preview models after production
  // FIXME: this needs to be done before..
  // if (a.isPreview && !b.isPreview)
  //   return 1;
  // if (!a.isPreview && b.isPreview)
  //   return -1;

  // sort as per their order in the known models
  const aIndex = _knownMoonshotModels.findIndex(base => a.id.startsWith(base.idPrefix));
  const bIndex = _knownMoonshotModels.findIndex(base => b.id.startsWith(base.idPrefix));
  if (aIndex !== -1 && bIndex !== -1)
    return aIndex - bIndex;

  return a.id.localeCompare(b.id);
}
