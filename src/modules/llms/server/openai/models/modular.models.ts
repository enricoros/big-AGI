import * as z from 'zod/v4';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { Release } from '~/common/app.release';
import { serverCapitalizeFirstLetter } from '~/server/wire';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { fromManualMapping, llmDevCheckModels_DEV, llmsDefineManualMappings, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * MiniMax      M3 -> M3.1 Flash
 * DeepSeek     V4.1 Flash 1017 -> V4.1 Flash 1214
 * GLM          5.3; 5.3 Flash
 * Qwen         3.8 27B
 * Gemma        4 31B
 * Gone         MiniMax M3: off the list, its row stays until a call to it fails
 *
 * MiniMax M3.1 Flash   always reasons; M3 can turn it off
 * GLM 5.3      no level turns thinking off
 * </lineup> */

/* <upkeep>
 * sources    docs.modular.com/models.md (ids, context, which have a shared endpoint) and changelog.md; modular.com/models/<slug>
 *            for prices, as the modular.com/pricing table lacks the newer models. The pages disagree with one another:
 *            GLM 5.3 Flash is listed and its page says Shared, models.md says it is not
 * keys       MODULAR_API_KEY
 * list       ids, `created` and `owned_by` only: no capabilities, context or prices. Ids are case-sensitive, mostly the
 *            HuggingFace repo names, and get renamed without notice. Image models are listed too
 * alive      a retired or renamed id 404s. 401 is also an account out of credits or over its monthly spend limit
 * probe      an oversized prompt 400s and states the context limit: measured on MiniMax M3.1 Flash, DeepSeek 1017, GLM 5.3 and
 *            Qwen. An oversized max_tokens is clamped in silence, so the output caps here are unverified. An effort level that
 *            the model lacks should 400, per the docs, but some are accepted and change nothing: compare reasoning tokens
 * rows       pubDate is the creator's. A model without a shared endpoint (dedicated deployments only) gets no row
 * followers  none: no other vendor reads these rows, and no Auto pick names them
 * </upkeep> */

// --- Modular Model ID inference (auto-derived from _modularKnownModels) ---
export type LlmsModularModelId = typeof _modularKnownModels[number]['idPrefix'];


const _wireModularModelItemSchema = z.object({
  id: z.string(), // only strictly required field
  object: z.string().nullish(),
  created: z.number().nullish(),
  owned_by: z.string().nullish(),
});


// GLM effort ladder on Modular: 'high' the reduced tier, 'max' the deep tier (= vendor default).
// 'none'/'low'/'medium' deliberately excluded - accepted, but measured indistinguishable from 'high' (no hard-off).
const _PS_GlmEffort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['high', 'max'] },
] as const;

// MiniMax on Modular: Off/On. 'none' = off (0 reasoning tokens); low..max accepted, measured indistinguishable from default.
const _PS_MiniMaxThinking: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
] as const;


// Shared endpoints of Modular Cloud, in display order
const _modularKnownModels = llmsDefineManualMappings([
  {
    idPrefix: 'MiniMaxAI/MiniMax-M3.1-Flash',
    label: 'MiniMax M3.1 Flash',
    pubDate: '20260927', // first vendor release, as the retired 'MiniMax-M3.1-Flash-Preview' (GA 20261019)
    description: '1M-context multimodal MoE for agentic coding and tool use, successor to M3. Reasoning always on.',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    // no Json: json_object returns '{}' or drops keys, json_schema strict once ran away into garbage
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    // no effort control: 'none' 400s ('this model requires adaptive thinking'); low..max accepted, measured no consistent effect
    chatPrice: { input: 0.15, output: 0.60, cache: { read: 0.015 } },
    // no benchmark: no arena row
  },
  {
    idPrefix: 'minimax/minimax-m3',
    label: 'MiniMax M3',
    pubDate: '20260601',
    description: '1M-context multimodal MoE, reasoning on by default (switchable off).',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    parameterSpecs: _PS_MiniMaxThinking,
    benchmark: { cbaElo: 1432 }, // lmarena: minimax-m3
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.06 } },
  },
  {
    idPrefix: 'deepseek/deepseek-v4.1-flash-1214',
    label: 'DeepSeek V4.1 Flash 1214',
    pubDate: '20261214', // = deepseek.models.ts 'deepseek-flash'
    description: 'DeepSeek V4.1 Flash 1214 checkpoint: 1M-context multimodal MoE (552B) with parallel tool calls for faster agentic tasks and stronger computer use. Reasoning on by default (effort control, switchable off).',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }], // the ladder of 1017, not measured on this id
    benchmark: { cbaElo: 1474 }, // = deepseek.models.ts 'deepseek-flash'
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } },
  },
  {
    idPrefix: 'deepseek/deepseek-v4.1-flash-1017',
    label: 'DeepSeek V4.1 Flash 1017',
    hidden: true, // superseded by deepseek/deepseek-v4.1-flash-1214
    pubDate: '20261017', // 1017 checkpoint release (DeepSeek-direct 'deepseek-flash' serves 1214 since 2026-12-14)
    description: 'DeepSeek V4.1 Flash 1017 checkpoint: 1M-context multimodal MoE (552B) with stronger agentic coding and shorter outputs. Reasoning on by default (effort control, switchable off).',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    // family ladder: 'none' = off (0 reasoning tokens), 'max' the deep tier; 'minimal'/'medium' 400, 'xhigh' measures as 'high'
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    benchmark: { cbaElo: 1474 }, // lmarena: deepseek-v4.1-flash-20260910-max, 2026-11-22 board (off the 2026-12-15 board); no 1017 row
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } },
  },
  {
    idPrefix: 'google/gemma-4-31b-it',
    label: 'Gemma 4 31B',
    pubDate: '20260402',
    description: 'Google Gemma 4 31B instruction-tuned, text+image input. Served as NVIDIA NVFP4 (4-bit) quantization.',
    contextWindow: 262144,
    maxCompletionTokens: 32768,
    // no Reasoning (the catalog claims it, but this deployment exposes no reasoning surface) and no Json
    // (json_object emits type-corrupted output here)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_PromptCaching],
    benchmark: { cbaElo: 1452 }, // lmarena: gemma-4-31b
    chatPrice: { input: 0.25, output: 0.65, cache: { read: 0.08 } },
  },
  {
    idPrefix: 'qwen/qwen3.8-27b',
    label: 'Qwen3.8 27B',
    pubDate: '20260814', // = alibaba.models.ts 'qwen3.8-27b'
    description: 'Qwen3.8 27B open-weights dense vision-language model, reasoning on by default (effort control). Served as NVFP4 (4-bit) quantization, 256K context on the shared endpoint (native: 1M).',
    contextWindow: 262144,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching],
    // model-card ladder (xhigh = default) + 'none' = off; the template groups high/xhigh/max/unset into one tier
    parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['none', 'low', 'medium', 'xhigh'] }],
    benchmark: { cbaElo: 1436 }, // lmarena: qwen3.8-27b
    chatPrice: { input: 0.50, output: 3.00, cache: { read: 0.10 } },
  },
  {
    idPrefix: 'zai-org/glm-5.3',
    label: 'GLM 5.3',
    pubDate: '20260814', // = zai.models.ts 'glm-5.3'
    description: 'Zhipu GLM-5.3, post-trained on the GLM-5.2 base for frontier coding and long-horizon agentic work, reasoning on by default (effort control), text-only. Full 1M context.',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    parameterSpecs: _PS_GlmEffort,
    benchmark: { cbaElo: 1481 }, // lmarena: glm-5.3-max
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.26 } },
  },
  {
    idPrefix: 'zai-org/glm-5.3-flash',
    label: 'GLM 5.3 Flash',
    pubDate: '20260825', // = zai.models.ts 'glm-5.3-flash'
    description: 'Zhipu GLM-5.3 Flash, natively multimodal MoE (320B, 18B active) with text and image input. Reasoning always on. 1M context.',
    contextWindow: 1048576,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    // no effort control until measured here: the creator documents low, high and max, but on GLM 5.3 this host makes 'low' the same as 'high'
    benchmark: { cbaElo: 1474 }, // = zai.models.ts 'glm-5.3-flash'
    chatPrice: { input: 0.15, output: 0.50, cache: { read: 0.03 } },
  },
]);


function _prettyModelId(id: string): string {
  // fallback labeler for unknown models, e.g. "deepseek-ai/DeepSeek-V3" => "DeepSeek V3"
  return (id.split('/').pop() || id)
    .replaceAll(/[_-]/g, ' ')
    .split(' ')
    .map(serverCapitalizeFirstLetter)
    .join(' ')
    .trim();
}


export function modularModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {

  // tolerant top-level unwrap: accept a plain array or `{ data: [...] }`, else fall back to []
  let rawItems: unknown[] = [];
  if (Array.isArray(wireModels))
    rawItems = wireModels;
  else if (wireModels && typeof wireModels === 'object' && Array.isArray((wireModels as { data?: unknown[] }).data))
    rawItems = (wireModels as { data: unknown[] }).data;

  const descriptions: ModelDescriptionSchema[] = [];

  for (const rawItem of rawItems) {
    // per-item safeParse: one bad entry never crashes the rest
    const { data: model, error } = _wireModularModelItemSchema.safeParse(rawItem);
    if (error || !model?.id) {
      if (error) console.warn('[DEV] modular: skipping invalid model entry', z.prettifyError(error));
      continue;
    }

    // skip image-generation ids: they surface in /v1/models but serve (if at all) only via
    // /v1/images/generations, so a chat-shaped row would be wrong (FLUX.2-klein-4B, 2026-08-14)
    if (model.id.startsWith('black-forest-labs/'))
      continue;

    // known models get full caps/pricing; unknown ids (day-zero cloud additions, or any model on a
    // self-hosted MAX host) stay visible with a conservative chat-only shape and no context window;
    // the '[?]' label prefix + null contextWindow mark them uncurated, which holds them off the
    // llm-registry-sync publication push (same convention as nvidianim 0-day arrivals)
    descriptions.push(fromManualMapping(_modularKnownModels, model.id, model.created ?? undefined, undefined, {
      idPrefix: model.id,
      label: llmsLabelUncurated(_prettyModelId(model.id)),
      description: `New Modular arrival '${model.id}', not yet curated - capabilities and context window unverified.`,
      contextWindow: null,
      interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn],
      hidden: false,
    }));
  }

  // DEV: rows that Modular no longer lists. New ids are not checked here: they show with the '[?]' label
  // (a custom host is a self-hosted MAX server, with any models: only a list with some of our ids is Modular Cloud's)
  if (Release.IsNodeDevBuild) {
    const knownIds: string[] = _modularKnownModels.map(({ idPrefix }) => idPrefix);
    const listedIds = descriptions.map(({ id }) => id);
    if (listedIds.some(id => knownIds.includes(id)))
      llmDevCheckModels_DEV('Modular', listedIds, knownIds, { checkUnknown: false });
  }

  // sort into editorial display order (= _modularKnownModels array order; unknown models sort at their
  // family slot via prefix else last, ties by id)
  const _rank = (id: string) => {
    const exact = _modularKnownModels.findIndex(known => id === known.idPrefix);
    if (exact !== -1) return exact;
    const prefix = _modularKnownModels.findIndex(known => id.startsWith(known.idPrefix));
    return prefix === -1 ? _modularKnownModels.length : prefix;
  };
  return descriptions.sort((a, b) => _rank(a.id) - _rank(b.id) || a.id.localeCompare(b.id));
}
