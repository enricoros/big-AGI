import * as z from 'zod/v4';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { llmDevCheckModels_DEV } from '../../models.mappings';


/* <lineup>
 * Large        Large 3 (2512) -> Large 4 (4-0)
 * Medium       Medium 3, 3.1, Magistral Medium -> Medium 3.5 (2604) -> Large 4
 * Small        Magistral Small -> Small 4 (2603)
 * Ministral    Ministral 3 3B, 8B, 14B (2512)
 * Code         Codestral 25.08 (2508); Devstral 2 -> Medium 3.5
 * Voice        Voxtral Small (2507)
 * Hosted       Z.ai GLM 5.2 -> GLM 5.3, GLM 5.3 Flash; DeepSeek V4.1 Flash (1017), in preview
 * Gone         Medium 3 and 3.1, Devstral 2, Labs Devstral Small, Leanstral 1.5; Mistral 7B, whose hidden row stays
 *
 * Large 4      thinks always, by level, also when no level is sent
 * Medium 3.5, Small 4   reasoning on or off. Large 3, Ministral 3, Codestral and Voxtral refuse reasoning_effort
 * GLM 5.3      thinks always, as on Z.ai; GLM 5.2 can turn it off
 * DeepSeek V4.1 Flash   answers without thinking when no level is sent
 * Hosted       served unmodified. Scored 2 below the creator's board row, so that the creator's own ranks first
 * </lineup> */

/* <upkeep>
 * sources    docs.mistral.ai/models and its deprecated and retired table (dates, replacements); inference/pricing for the rates
 *            of active models; the cards /models/<slug> for the rest. Slugs are doc names, not API ids, and guessing them 404s:
 *            curl -sL docs.mistral.ai/models | grep -o 'href="/models/[a-z0-9._-]*'. Also resources/changelogs.
 *            mistral.ai/pricing renders client-side
 * keys       MISTRAL_API_KEY
 * list       /v1/models: aliases, capabilities (reasoning too) and max_context_length, which is the context and wins over the
 *            cards. `created` is the same for every model. `deprecation` is the retirement date, often null: the docs table
 *            is the record
 * alive      1 token. labs-* ids 403 until an org admin enables Labs
 * probe      an effort level that the model lacks 400s and names the ones it takes (Large 4, GLM 5.3). Caching is opt-in:
 *            cached_tokens stays 0 without prompt_cache_key (Small 4, 32K prompt), which AIX does not send: cache.read is inert
 * remove     a retired model leaves the list: its rows go after a failed 1-token call, as no reseller reads them
 * followers  OpenRouter (Large 4's levels, in openrouter.models.ts); NVIDIA NIM (`// = mistral.models.ts`); names
 *            (prettyShortChatModelName); the 'mistral' dialect in openai.chatCompletions.ts
 * </upkeep> */


// configuration
const DEV_DEBUG_MISTRAL_MODELS = Release.IsNodeDevBuild; // not in staging to reduce noise


// [Mistral]
// Updated 2026-11-19
// - models on: https://docs.mistral.ai/models/overview (redirects to /models; cards at /models/<slug>)
// - pricing on: https://docs.mistral.ai/inference/pricing (now server-rendered; cards carry the same numbers)
// - benchmark elo on CBA
// - prompt caching: the pricing table publishes a 'Cached input' rate (mostly 10% of input) for every priced row, modeled below as cache.read;
//   it is opt-in, not automatic (2026-08-17 probe on mistral-small-latest, 32617-token prompt: 3 identical requests without
//   'prompt_cache_key' all returned cached_tokens=0, the same prompt with the key returned cached_tokens=32592), and AIX does not
//   send 'prompt_cache_key' yet - so the rate is inert until it does, and correct the moment it starts

type _MistralModelDef = {
  label?: string; // override the API-provided name
  pubDate: string; // YYYYMMDD - earliest public availability (announcement / La Plateforme / HF upload)
  chatPrice?: { input: number; output: number; cache?: { read: number } };
  benchmark?: { cbaElo: number };
  parameterSpecs?: ModelDescriptionSchema['parameterSpecs'];
  hidden?: boolean;
};

// [Mistral, 2026-08-17] reasoning_effort: Medium 3.5 (2604) and Small 4 (2603) accept exactly none|high (probed), every
// other Mistral-built model rejects the field. Alias rows carry their own defs, so each repeats the spec.
const _PS_MistralEffort: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
];

// [Mistral, 2026-11-05] Large 4 takes low|medium|high and cannot turn thinking off (none|minimal|xhigh|max 400
// "supported values: [high, low, medium]"; it thinks when the field is omitted).
const _PS_MistralLarge4Effort: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] },
];

// [Mistral, 2026-08-24] the third-party GLM 5.2 takes the full API-wide effort enum instead (probed: none|low|high|max
// all 200, 'none' returns a plain answer with no thinking block, the others return one).
const _PS_MistralGlmEffort: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
];

// [Mistral, 2026-10-07] GLM 5.3 drops 'none': thinking is compulsory, as on Z.ai's own API (probed: low|high|max 200,
// none|minimal|medium|xhigh 400 "supported values: ['low', 'high', 'max']").
const _PS_MistralGlm53Effort: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['low', 'high', 'max'] },
];

// [Mistral, 2026-11-05] DeepSeek V4.1 Flash takes none|low|high|xhigh|max (minimal|medium 400; 'xhigh' is outside our enum),
// and answers without thinking when the field is omitted.
const _PS_MistralDeepSeekEffort: _MistralModelDef['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
];

const _knownMistralModelDetails: Record<string, _MistralModelDef> = {

  // Mistral Large 4 (Oct 2026 preview, GA Nov 2026)
  'mistral-large-4-0': { pubDate: '20261006', chatPrice: { input: 0.7, output: 2.1, cache: { read: 0.07 } }, parameterSpecs: _PS_MistralLarge4Effort, benchmark: { cbaElo: 1425 } }, // MoE 52B active / 1.05T total + 1.6B vision encoder, open weights (leaderboard: mistral-large-4 = 1425)
  'mistral-large-4': { pubDate: '20261006', chatPrice: { input: 0.7, output: 2.1, cache: { read: 0.07 } }, parameterSpecs: _PS_MistralLarge4Effort, hidden: true }, // symlink
  'mistral-large-latest': { pubDate: '20261006', chatPrice: { input: 0.7, output: 2.1, cache: { read: 0.07 } }, parameterSpecs: _PS_MistralLarge4Effort, hidden: true }, // -> Large 4

  // Premier models - Mistral 3 (Dec 2025)
  'mistral-large-2512': { pubDate: '20251202', chatPrice: { input: 0.5, output: 1.5, cache: { read: 0.05 } }, benchmark: { cbaElo: 1415 } }, // Mistral Large 3 - MoE 41B active / 675B total; DEPRECATED 2026-10-31, retires 2027-04-30 -> Large 4 (leaderboard: mistral-large-3 = 1415)

  'mistral-medium-2604': { label: 'Mistral Medium (2604)', pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, benchmark: { cbaElo: 1426 } }, // Mistral Medium 3.5 - frontier-class multimodal, adjustable reasoning (reasoning_effort: none|high), Modified MIT; DEPRECATED 2026-10-31, retires 2027-04-30 -> Large 4 (leaderboard: mistral-medium-3.5 = 1426)
  // RETIRED 2026-08-31 (gone from the API, docs retired table -> Mistral Medium 3.5): mistral-medium-2508 (3.1), mistral-medium-2505 (3)
  'mistral-medium-latest': { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2604
  'mistral-medium': { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2604 (the legacy 2312 prototype ID was reassigned)
  'mistral-medium-3-5': { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2604
  'mistral-medium-3.5': { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2604
  'mistral-medium-3': { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2604
  'mistral-vibe-cli-latest': { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2604 (Vibe CLI alias)
  'mistral-vibe-cli-with-tools': { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2604 (Vibe CLI alias)
  'magistral-medium-latest': { pubDate: '20260428', chatPrice: { input: 1.5, output: 7.5, cache: { read: 0.15 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2604 (the Magistral Medium line was folded into Medium 3.5)

  // RETIRED (gone from the API, docs retired table -> Mistral Medium 3.5): devstral-2512 (Devstral 2), retired 2026-07-31, and its
  // devstral-latest / devstral-medium-latest / mistral-code-agent-latest aliases; labs-devstral-small-2512 retired 2026-03-31

  'codestral-2508': { pubDate: '20250730', chatPrice: { input: 0.3, output: 0.9, cache: { read: 0.03 } } }, // code generation (Codestral 25.08)
  'codestral-latest': { pubDate: '20250730', chatPrice: { input: 0.3, output: 0.9, cache: { read: 0.03 } }, hidden: true }, // symlink
  'mistral-code-latest': { pubDate: '20250730', chatPrice: { input: 0.3, output: 0.9, cache: { read: 0.03 } }, hidden: true }, // symlink
  'mistral-code-fim-latest': { pubDate: '20250730', chatPrice: { input: 0.3, output: 0.9, cache: { read: 0.03 } }, hidden: true }, // symlink

  'voxtral-small-2507': { label: 'Voxtral Small (2507)', pubDate: '20250715', chatPrice: { input: 0.1, output: 0.4 } }, // voice (text tokens; audio input billed $0.004/min, not modeled)
  'voxtral-small-latest': { pubDate: '20250715', chatPrice: { input: 0.1, output: 0.4 }, hidden: true }, // symlink

  // Ministral 3 family (Dec 2025) - multimodal, multilingual, Apache 2.0
  'ministral-14b-2512': { pubDate: '20251202', chatPrice: { input: 0.2, output: 0.2, cache: { read: 0.02 } } }, // Ministral 3 14B
  'ministral-14b-latest': { pubDate: '20251202', chatPrice: { input: 0.2, output: 0.2, cache: { read: 0.02 } }, hidden: true }, // symlink

  'ministral-8b-2512': { pubDate: '20251202', chatPrice: { input: 0.15, output: 0.15, cache: { read: 0.015 } } }, // Ministral 3 8B
  'ministral-8b-latest': { pubDate: '20251202', chatPrice: { input: 0.15, output: 0.15, cache: { read: 0.015 } }, hidden: true }, // symlink

  'ministral-3b-2512': { pubDate: '20251202', chatPrice: { input: 0.1, output: 0.1, cache: { read: 0.01 } } }, // Ministral 3 3B
  'ministral-3b-latest': { pubDate: '20251202', chatPrice: { input: 0.1, output: 0.1, cache: { read: 0.01 } }, hidden: true }, // symlink

  // Open models
  'mistral-small-2603': { pubDate: '20260316', chatPrice: { input: 0.15, output: 0.6, cache: { read: 0.015 } }, parameterSpecs: _PS_MistralEffort }, // Mistral Small 4 - 119B hybrid (instruct+reasoning+coding), 256k ctx, reasoning_effort: none|high
  'mistral-small-latest': { pubDate: '20260316', chatPrice: { input: 0.15, output: 0.6, cache: { read: 0.015 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2603
  'magistral-small-latest': { pubDate: '20260316', chatPrice: { input: 0.15, output: 0.6, cache: { read: 0.015 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2603 (the Magistral Small line was folded into Small 4)
  'mistral-vibe-cli-fast': { pubDate: '20260316', chatPrice: { input: 0.15, output: 0.6, cache: { read: 0.015 } }, parameterSpecs: _PS_MistralEffort, hidden: true }, // → 2603 (Vibe CLI alias)

  // RETIRED (gone from the API, docs retired table, no replacement): labs-leanstral-1-5-1 / labs-leanstral-1-5 (Leanstral 1.5), retired 2026-09-30

  // Third-party hosted - Mistral serves the model unmodified
  'zai-glm-5-3': { label: 'Z.ai GLM 5.3', pubDate: '20260814', chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.14 } }, parameterSpecs: _PS_MistralGlm53Effort, benchmark: { cbaElo: 1481 - 2 } }, // 1M ctx, 128k max output, text-only; GA on Mistral 2026-09-28 (lmarena: glm-5.3-max - 2, yield to native vendor)
  'zai-glm-5': { pubDate: '20260814', chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.14 } }, parameterSpecs: _PS_MistralGlm53Effort, hidden: true }, // -> zai-glm-5-3
  'zai-glm-latest': { pubDate: '20260814', chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.14 } }, parameterSpecs: _PS_MistralGlm53Effort, hidden: true }, // -> zai-glm-5-3
  'zai-glm-5-3-flash': { label: 'Z.ai GLM 5.3 Flash', pubDate: '20260825', chatPrice: { input: 0.15, output: 0.5, cache: { read: 0.03 } }, parameterSpecs: _PS_MistralGlm53Effort, benchmark: { cbaElo: 1474 - 2 } }, // 320B MoE (18B active), 1M ctx, 128k max output, image input; GA on Mistral 2026-10-22 (lmarena: glm-5.3-flash - 2, yield to native vendor)
  'zai-glm-5-2': { label: 'Z.ai GLM 5.2', pubDate: '20260616', chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.14 } }, parameterSpecs: _PS_MistralGlmEffort, benchmark: { cbaElo: 1471 - 2 }, hidden: true }, // DEPRECATED 2026-09-29, docs: retired 2026-10-31 -> GLM 5.3, yet still listed; 1M ctx, 128k max output (lmarena: glm-5.2-max - 2, yield to native vendor)
  'glm-5-2': { pubDate: '20260616', chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.14 } }, parameterSpecs: _PS_MistralGlmEffort, hidden: true }, // -> zai-glm-5-2
  'deepseek-v4-1-flash-1017': { label: 'DeepSeek V4.1 Flash (1017)', pubDate: '20261017', chatPrice: { input: 0.3, output: 1.2, cache: { read: 0.007 } }, parameterSpecs: _PS_MistralDeepSeekEffort, benchmark: { cbaElo: 1474 - 2 } }, // 1M ctx, 128k max output, image input; Public Preview on Mistral (lmarena: deepseek-v4.1-flash-20260910-max, 2026-11-22 board - 2, no 1017 row; yield to native vendor)

  // Legacy (kept for reference, no longer in API)
  'open-mistral-7b': { pubDate: '20230927', chatPrice: { input: 0.25, output: 0.25 }, hidden: true },
};


const mistralModelFamilyOrder = [
  'mistral-large-4',      // Mistral Large 4 - must come before generic 'mistral-large'
  // Mistral 3 (Dec 2025)
  'mistral-large-2512',   // Mistral Large 3 - specific prefix must come before generic 'mistral-large'
  'ministral-14b',
  'ministral-8b',
  'ministral-3b',
  // Premier
  'magistral-medium',
  'mistral-medium',
  'mistral-vibe-cli',     // alternate IDs for Mistral Medium 3.5 (except '-fast', matched by exact ID below)
  'mistral-large',        // Generic fallback for other mistral-large variants
  'codestral',
  'mistral-code',         // alternate IDs for Codestral
  'magistral-small',
  'mistral-small',
  'mistral-vibe-cli-fast', // Mistral Small 4 (exact ID: takes precedence over the 'mistral-vibe-cli' prefix above)
  'voxtral-small',
  'voxtral-mini',
  'mistral-embed',
  'mistral-ocr',
  'codestral-embed',
  'mistral-moderation',
  // Third-party hosted
  'zai-glm',
  'glm-',
  'deepseek-',
  // Legacy (no longer in API, kept for fallback)
  'open-mistral-7b',
  // Symlinks at the bottom
  '🔗',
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
    // .replace(/^(mistral|codestral|pixtral|magistral|ministral|devstral)-/, '')
    .replace(/-(2\d{3})$/, ' ($1)')
    .replace(/-(latest|embed)$/, ' ($1)')
    .replaceAll(/[_-]/g, ' ')
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function _mistralCapabilitiesToInterfaces(capabilities: WireMistralModel['capabilities'], modelId: string) {
  // everyone gets Chat
  const interfaces = [LLM_IF_OAI_Chat];
  if (!capabilities || capabilities.function_calling)
    interfaces.push(LLM_IF_OAI_Fn);
  if (!capabilities || capabilities.vision)
    interfaces.push(LLM_IF_OAI_Vision);
  // if (!capabilities || capabilities.audio)
  //   interfaces.push(...audio input...); // Voxtral
  // Add reasoning interface (the 'reasoning' capability flag appeared in 2026, superseding the magistral-only heuristic)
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

  // 2B. remove the latest entries from the groups
  const notSymlinks = aliasGroups.map(group => {
    const sortedIds = Array.from(group).sort();

    const yymmModels = sortedIds.filter(id => /-\d{4}$/.test(id));

    // pick the newest YYMM model if exists, otherwise pick the 2nd element otherwise the 1st
    return !yymmModels.length ? sortedIds[sortedIds.length > 1 ? 1 : 0]
      : yymmModels.sort((a, b) => parseInt(b.slice(-4), 10) - parseInt(a.slice(-4), 10))[0];
  }).filter(Boolean);


  // 3. Map the API models to our ModelDescriptionSchema
  const models = mistralModels.map((mistralModel): ModelDescriptionSchema => {
    const { id, created, capabilities, name, description, max_context_length } = mistralModel;

    const isSymlink = !notSymlinks.includes(id);
    const prettyName = _prettyMistralName(name);

    const extraDetails = _knownMistralModelDetails[id] || {};
    const labelOverride = extraDetails.label;

    return {
      id: id,
      label: labelOverride ?? (!isSymlink ? prettyName : `🔗 ${id} -> ${prettyName}`),
      created: created || 0,
      updated: /*updated ||*/ created || 0,
      description: description,
      contextWindow: max_context_length ?? null, // schema requires the field today; null (not a guess) if it ever loosens
      interfaces: _mistralCapabilitiesToInterfaces(capabilities, id),
      // maxCompletionTokens: ...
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
    // if (prevModel.hidden) continue;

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
      ignoreStale: ['open-mistral-7b'], // legacy, kept for reference, never listed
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

  created: z.number(),  // it's the same number for all models...
  owned_by: z.string(), // not useful, always 'mistralai'
  type: z.string(), // 'base'

  capabilities: z.object({
    completion_chat: z.boolean(), // used to remove other models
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

  // UI description fields
  name: z.string(),
  description: z.string(),
  aliases: z.array(z.string()),

  // very useful
  max_context_length: z.number(),

  // misc, not used
  default_model_temperature: z.number().nullish(),
  // deprecation: z.any(),
  // deprecation_replacement_model: z.string().nullable(),
});

const wireMistralModelsListSchema = z.array(wireMistralModelSchema);
