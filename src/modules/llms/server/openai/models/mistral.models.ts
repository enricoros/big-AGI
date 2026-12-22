import * as z from 'zod/v4';

import { DModelInterfaceV1, LLM_IF_NoTemperature, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { llmDevCheckModels_DEV } from '../../models.mappings';


/* <lineup>
 * Mistral 5    Flash, Nano (5-0), in preview
 * Large        Large 3 (2512) -> Large 4 (4-0)
 * Medium       Medium 3, 3.1, Magistral Medium -> Medium 3.5 (2604) -> Large 4
 * Small        Magistral Small -> Small 4 (2603)
 * Ministral    Ministral 3 3B, 8B, 14B (2512)
 * Code         Codestral 25.08 (2508), with no successor named; Devstral 2 -> Medium 3.5
 * Voice        Voxtral Small (2507)
 * Hosted       Z.ai GLM 5.2 -> GLM 5.3, GLM 5.4 beside it; GLM 5.3 Flash; DeepSeek V4.1 Flash (1017), in preview
 * Gone         Medium 3 and 3.1, Devstral 2, Labs Devstral Small, Leanstral 1.5, GLM 5.2; Mistral 7B, whose hidden row stays
 *
 * Mistral 5    thinks always, by level, also when no level is sent. Sampling is fixed: see _IF_Mistral5
 * Large 4      thinks always, by level, also when no level is sent
 * Medium 3.5, Small 4   reasoning on or off. Large 3, Ministral 3, Codestral and Voxtral refuse reasoning_effort
 * GLM 5.3, 5.4 no level turns thinking off, as on Z.ai; at 'low' an easy prompt gets no thinking block. 5.4 reads images
 * DeepSeek V4.1 Flash   answers without thinking when no level is sent
 * Hosted       served unmodified, but for GLM 5.4, which the list describes as 'OPD NVFP4' (NVFP4 is a 4-bit format).
 *              Scored 2 below the creator's board row, so that the creator's own ranks first
 * </lineup> */

/* <upkeep>
 * sources    docs.mistral.ai/llms.txt indexes every page, each with a markdown twin at /llms/<path>/llms.txt: /models and its
 *            deprecated and retired table (dates, replacements), /inference/pricing for the rates of active models, the cards
 *            /models/<slug> for the rest, /resources/release-notes/<date-slug>. Slugs are doc names, not API ids.
 *            A cached input price that the pricing table leaves out is 10% of the input. mistral.ai/pricing renders client-side
 * keys       MISTRAL_API_KEY
 * list       /v1/models: aliases, capabilities (reasoning too) and max_context_length, which is the context and wins over the
 *            cards. `created` is the same for every model. We do not parse: reasoning_efforts, the levels of each model, equal
 *            to the probes on Mistral 5 and GLM 5.4, and to the presets here but for DeepSeek's xhigh; released_at, null on
 *            the newest; max_images; billing_model_name; deprecation, the retirement date, often null, next to
 *            deprecation_replacement_model. The docs table is the record for dates
 * alive      1 token, then read `model` in the answer: a retired id 400s (invalid_model, GLM 5.2) or is answered by its
 *            replacement (open-mistral-7b by ministral-8b-latest). labs-* ids 403 until an org admin enables Labs
 * probe      unknown fields 422, so acceptance means that the field exists. An effort level that the model lacks 400s and
 *            names the ones it takes. Caching is automatic: the second request with the same 10K prefix reads it from cache,
 *            with or without prompt_cache_key (Mistral 5, Large 4, Small 4; GLM 5.4 on the third)
 * remove     a retired model leaves the list: its rows go after a failed 1-token call, as no reseller reads them
 * followers  OpenRouter (Large 4's levels, in openrouter.models.ts); NVIDIA NIM (`// = mistral.models.ts`); names
 *            (prettyShortChatModelName); the 'mistral' dialect in openai.chatCompletions.ts
 * </upkeep> */


// configuration
const DEV_DEBUG_MISTRAL_MODELS = Release.IsNodeDevBuild; // not in staging to reduce noise


type _MistralModelDef = {
  label?: string; // override the API-provided name
  pubDate: string; // YYYYMMDD
  chatPrice?: { input: number; output: number; cache?: { read: number } };
  benchmark?: { cbaElo: number };
  parameterSpecs?: ModelDescriptionSchema['parameterSpecs'];
  interfaces?: DModelInterfaceV1[]; // on top of those that the list's capabilities give
  hidden?: boolean; // an alias, or a model that the vendor replaced. The row without it is the id that its alias group shows
};

const _PS_MistralEffort: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
];

const _PS_MistralLarge4Effort: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] }, // none, minimal, xhigh and max 400
];

const _PS_MistralLowHighMax: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['low', 'high', 'max'] }, // none, minimal, medium and xhigh 400
];

const _PS_MistralDeepSeekEffort: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }, // minimal and medium 400; it takes 'xhigh', which this enum lacks
];

// a temperature or top_p other than 1, or a penalty other than 0, 400s: 'controlled by reasoning_effort for this model'
const _IF_Mistral5: DModelInterfaceV1[] = [LLM_IF_NoTemperature];

// the list's ids are looked up exactly: an alias without its own row has no price or levels
const _DEF_Mistral5Flash: _MistralModelDef = { pubDate: '20261217', chatPrice: { input: 0.21, output: 0.6, cache: { read: 0.025 } }, parameterSpecs: _PS_MistralLowHighMax, interfaces: _IF_Mistral5 };
const _DEF_Mistral5Nano: _MistralModelDef = { pubDate: '20261217', chatPrice: { input: 0.105, output: 0.3, cache: { read: 0.0125 } }, parameterSpecs: _PS_MistralLowHighMax, interfaces: _IF_Mistral5 };
const _DEF_Large4: _MistralModelDef = { pubDate: '20261006', chatPrice: { input: 0.7, output: 2.1, cache: { read: 0.07 } }, parameterSpecs: _PS_MistralLarge4Effort };
const _DEF_Medium35: _MistralModelDef = { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort };
const _DEF_Codestral2508: _MistralModelDef = { pubDate: '20250730', chatPrice: { input: 0.3, output: 0.9, cache: { read: 0.03 } } };
const _DEF_Small4: _MistralModelDef = { pubDate: '20260316', chatPrice: { input: 0.15, output: 0.6, cache: { read: 0.015 } }, parameterSpecs: _PS_MistralEffort };
const _DEF_Glm53: _MistralModelDef = { pubDate: '20260814', chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.14 } }, parameterSpecs: _PS_MistralLowHighMax };

const _knownMistralModelDetails: Record<string, _MistralModelDef> = {

  // scores are guesses, above Large 4, where Mistral's own evals place both
  'mistral-5-0-flash': { ..._DEF_Mistral5Flash, benchmark: { cbaElo: 1425 + 4 } },
  'mistral-5-flash': { ..._DEF_Mistral5Flash, hidden: true },
  'mistral-5-0-nano': { ..._DEF_Mistral5Nano, benchmark: { cbaElo: 1425 + 2 } },
  'mistral-5-nano': { ..._DEF_Mistral5Nano, hidden: true },

  'mistral-large-4-0': { ..._DEF_Large4, benchmark: { cbaElo: 1425 } },
  'mistral-large-4': { ..._DEF_Large4, hidden: true },
  'mistral-large-latest': { ..._DEF_Large4, hidden: true },

  'mistral-large-2512': { pubDate: '20251202', chatPrice: { input: 0.5, output: 1.5, cache: { read: 0.05 } }, benchmark: { cbaElo: 1415 }, hidden: true }, // retires 2027-04-30

  'mistral-medium-2604': { label: 'Mistral Medium (2604)', ..._DEF_Medium35, benchmark: { cbaElo: 1426 }, hidden: true }, // retires 2027-04-30
  'mistral-medium-latest': { ..._DEF_Medium35, hidden: true },
  'mistral-medium': { ..._DEF_Medium35, hidden: true },
  'mistral-medium-3-5': { ..._DEF_Medium35, hidden: true },
  'mistral-medium-3.5': { ..._DEF_Medium35, hidden: true },
  'mistral-medium-3': { ..._DEF_Medium35, hidden: true },
  'mistral-vibe-cli-latest': { ..._DEF_Medium35, hidden: true },
  'mistral-vibe-cli-with-tools': { ..._DEF_Medium35, hidden: true },
  'magistral-medium-latest': { ..._DEF_Medium35, hidden: true },

  'codestral-2508': { ..._DEF_Codestral2508 }, // retires 2026-12-31
  'codestral-latest': { ..._DEF_Codestral2508, hidden: true },
  'mistral-code-latest': { ..._DEF_Codestral2508, hidden: true },
  'mistral-code-fim-latest': { ..._DEF_Codestral2508, hidden: true },

  'voxtral-small-2507': { label: 'Voxtral Small (2507)', pubDate: '20250715', chatPrice: { input: 0.1, output: 0.4 } }, // audio input is $0.004/min, not modeled
  'voxtral-small-latest': { pubDate: '20250715', chatPrice: { input: 0.1, output: 0.4 }, hidden: true },

  'ministral-14b-2512': { pubDate: '20251202', chatPrice: { input: 0.2, output: 0.2, cache: { read: 0.02 } } },
  'ministral-14b-latest': { pubDate: '20251202', chatPrice: { input: 0.2, output: 0.2, cache: { read: 0.02 } }, hidden: true },

  'ministral-8b-2512': { pubDate: '20251202', chatPrice: { input: 0.15, output: 0.15, cache: { read: 0.015 } } },
  'ministral-8b-latest': { pubDate: '20251202', chatPrice: { input: 0.15, output: 0.15, cache: { read: 0.015 } }, hidden: true },

  'ministral-3b-2512': { pubDate: '20251202', chatPrice: { input: 0.1, output: 0.1, cache: { read: 0.01 } } },
  'ministral-3b-latest': { pubDate: '20251202', chatPrice: { input: 0.1, output: 0.1, cache: { read: 0.01 } }, hidden: true },

  'mistral-small-2603': { ..._DEF_Small4 },
  'mistral-small-latest': { ..._DEF_Small4, hidden: true },
  'magistral-small-latest': { ..._DEF_Small4, hidden: true },
  'mistral-vibe-cli-fast': { ..._DEF_Small4, hidden: true },

  'zai-glm-5-4': { label: 'Z.ai GLM 5.4', pubDate: '20261123', chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.18 } }, parameterSpecs: _PS_MistralLowHighMax }, // no score, as the creator's row has none
  'zai-glm-5-3': { label: 'Z.ai GLM 5.3', ..._DEF_Glm53, benchmark: { cbaElo: 1481 - 2 } }, // glm-5.3-max
  'zai-glm-5': { ..._DEF_Glm53, hidden: true },
  'zai-glm-latest': { ..._DEF_Glm53, hidden: true },
  'glm-5-latest': { ..._DEF_Glm53, hidden: true },
  'glm-5-latest-short': { ..._DEF_Glm53, hidden: true },
  'zai-glm-5-3-flash': { label: 'Z.ai GLM 5.3 Flash', pubDate: '20260825', chatPrice: { input: 0.15, output: 0.5, cache: { read: 0.03 } }, parameterSpecs: _PS_MistralLowHighMax, benchmark: { cbaElo: 1474 - 2 } }, // glm-5.3-flash
  'deepseek-v4-1-flash-1017': { label: 'DeepSeek V4.1 Flash (1017)', pubDate: '20261017', chatPrice: { input: 0.3, output: 1.2, cache: { read: 0.007 } }, parameterSpecs: _PS_MistralDeepSeekEffort, benchmark: { cbaElo: 1474 - 2 } }, // deepseek-v4.1-flash-20260910-max: the board has no 1017 row

  'open-mistral-7b': { pubDate: '20230927', chatPrice: { input: 0.25, output: 0.25 }, hidden: true },
};


const mistralModelFamilyOrder = [
  'mistral-5-0-flash',
  'mistral-5-0-nano',
  'mistral-5',
  'mistral-large-4',      // before 'mistral-large'
  'mistral-large-2512',   // before 'mistral-large'
  'ministral-14b',
  'ministral-8b',
  'ministral-3b',
  'magistral-medium',
  'mistral-medium',
  'mistral-vibe-cli',     // Medium 3.5, except '-fast', matched by its exact id below
  'mistral-large',
  'codestral',
  'mistral-code',         // Codestral
  'magistral-small',
  'mistral-small',
  'mistral-vibe-cli-fast', // Small 4: the exact id wins over the 'mistral-vibe-cli' prefix
  'voxtral-small',
  'voxtral-mini',
  'mistral-embed',
  'mistral-ocr',
  'codestral-embed',
  'mistral-moderation',
  'zai-glm',
  'glm-',
  'deepseek-',
  'open-mistral-7b',
  '🔗',                   // symlinks at the bottom
];


function _mistralModelsSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  if (a.label.startsWith('🔗') && !b.label.startsWith('🔗')) return 1;
  if (!a.label.startsWith('🔗') && b.label.startsWith('🔗')) return -1;
  let aIndex = mistralModelFamilyOrder.findIndex(id => a.id === id);
  if (aIndex === -1)
    aIndex = mistralModelFamilyOrder.findIndex(prefix => a.id.startsWith(prefix));
  let bIndex = mistralModelFamilyOrder.findIndex(id => b.id === id);
  if (bIndex === -1)
    bIndex = mistralModelFamilyOrder.findIndex(prefix => b.id.startsWith(prefix));
  if (aIndex !== -1 && bIndex !== -1) {
    if (aIndex !== bIndex)
      return aIndex - bIndex;
    return b.label.localeCompare(a.label);
  }
  if (aIndex === -1 && bIndex === -1)
    return 0; // both outside the known families: keep the upstream order (-1 both ways was not a valid comparator)
  return aIndex !== -1 ? 1 : -1;
}


function _prettyMistralName(name: string): string {
  return name
    .replace(/-(2\d{3})$/, ' ($1)')
    .replace(/-(latest|embed)$/, ' ($1)')
    .replaceAll(/[_-]/g, ' ')
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function _mistralCapabilitiesToInterfaces(capabilities: WireMistralModel['capabilities'], modelId: string): DModelInterfaceV1[] {
  const interfaces = [LLM_IF_OAI_Chat];
  if (!capabilities || capabilities.function_calling)
    interfaces.push(LLM_IF_OAI_Fn);
  if (!capabilities || capabilities.vision)
    interfaces.push(LLM_IF_OAI_Vision);
  // 'magistral': from before the list had the reasoning flag
  if (capabilities?.reasoning || modelId.includes('magistral'))
    interfaces.push(LLM_IF_OAI_Reasoning);
  return interfaces;
}


export function mistralModels(wireModels: unknown): ModelDescriptionSchema[] {

  // 1. Parse and filter the API response
  const mistralModels = wireMistralModelsListSchema.parse(wireModels)
    .filter(m => !m.capabilities || m.capabilities.completion_chat) // removes: *-embed, *-moderation, *-ocr
    .filter(m => !m.id.includes('-ocr')); // explicit filter for OCR models


  // 2. Auto-hide models based on alias groups
  const aliasGroups = mistralModels.reduce((accGroups: Set<string>[], model) => {
    const modelIds = new Set([model.id, ...(model.aliases || [])]);

    // partition existing groups into those connected to the current model
    const connected = accGroups.filter(g => [...g].some(id => modelIds.has(id)));
    const unconnected = accGroups.filter(g => !connected.includes(g));

    // merge all connected groups with the current model's IDs into a single new group
    const mergedGroup = connected.reduce((merged, group) => {
      group.forEach(id => merged.add(id));
      return merged;
    }, modelIds);

    return [...unconnected, mergedGroup];
  }, []);

  // 2B. the id that each group shows: the listed one whose row is not hidden, else the newest YYMM, else the second, else the first
  const listedIds = new Set(mistralModels.map(m => m.id));
  const notSymlinks = aliasGroups.map(group => {
    const sortedIds = Array.from(group).filter(id => listedIds.has(id)).sort();

    const curatedId = sortedIds.find(id => _knownMistralModelDetails[id] && !_knownMistralModelDetails[id].hidden);
    if (curatedId) return curatedId;

    const yymmModels = sortedIds.filter(id => /-\d{4}$/.test(id));
    return !yymmModels.length ? sortedIds[sortedIds.length > 1 ? 1 : 0]
      : yymmModels.sort((a, b) => parseInt(b.slice(-4), 10) - parseInt(a.slice(-4), 10))[0];
  }).filter(Boolean);


  // 3. Map the API models to our ModelDescriptionSchema
  const models = mistralModels.map((mistralModel): ModelDescriptionSchema => {
    const { id, created, capabilities, name, description, max_context_length } = mistralModel;

    const isSymlink = !notSymlinks.includes(id);
    const prettyName = _prettyMistralName(name);

    const { interfaces: extraInterfaces, ...extraDetails } = _knownMistralModelDetails[id] || {};
    const labelOverride = extraDetails.label;

    return {
      id: id,
      label: labelOverride ?? (!isSymlink ? prettyName : `🔗 ${id} -> ${prettyName}`),
      created: created || 0,
      updated: created || 0,
      description: description,
      contextWindow: max_context_length ?? null, // schema requires the field today; null (not a guess) if it ever loosens
      interfaces: [..._mistralCapabilitiesToInterfaces(capabilities, id), ...(extraInterfaces ?? [])],
      // benchmark, chatPrice, parameterSpecs, hidden: provided by extraDetails below:
      ...extraDetails,
      // Override hidden only if not explicitly set in extraDetails
      hidden: extraDetails.hidden ?? !notSymlinks.includes(id),
    };
  });

  // 4. Sort
  models.sort(_mistralModelsSort);

  // 5. Hide - pass 2 - hide earlier models versions
  for (let i = 1; i < models.length; i++) {
    const currentModel = models[i];
    const prevModel = models[i - 1];

    if (currentModel.id.length > 4 && prevModel.id.length > 4 &&
      currentModel.id.slice(0, -4) === prevModel.id.slice(0, -4)) {
      currentModel.hidden = true;
    }
  }

  // 6. [DEV] check model definitions and pricing
  if (DEV_DEBUG_MISTRAL_MODELS) {

    // check stale model definitions (unknown check disabled - too many intentionally untracked models)
    const knownModelIds = Object.keys(_knownMistralModelDetails);
    llmDevCheckModels_DEV('Mistral', models.map(m => m.id), knownModelIds, {
      checkUnknown: false,
      ignoreStale: ['open-mistral-7b'], // never listed
    });

    // show missing pricing
    const missingPricing = knownModelIds.filter(id => !_knownMistralModelDetails[id].chatPrice);
    if (missingPricing.length > 0)
      console.log('[DEV] Mistral models missing pricing:', missingPricing);

  }

  return models;
}


/// Mistral Wire Parsers

type WireMistralModel = z.infer<typeof wireMistralModelSchema>;
const wireMistralModelSchema = z.object({

  id: z.string(),
  object: z.literal('model'),

  created: z.number(),
  owned_by: z.string(), // not useful, always 'mistralai'
  type: z.string(), // 'base'

  capabilities: z.object({
    completion_chat: z.boolean(),
    function_calling: z.boolean().nullish(),
    reasoning: z.boolean().nullish(),
    completion_fim: z.boolean().nullish(),
    fine_tuning: z.boolean().nullish(),
    vision: z.boolean().nullish(),
    ocr: z.boolean().nullish(),
    classification: z.boolean().nullish(),
    moderation: z.boolean().nullish(),
    audio: z.boolean().nullish(),
  }).nullish(),

  name: z.string(),
  description: z.string(),
  aliases: z.array(z.string()),

  max_context_length: z.number(),

  default_model_temperature: z.number().nullish(),
});

const wireMistralModelsListSchema = z.array(wireMistralModelSchema);
