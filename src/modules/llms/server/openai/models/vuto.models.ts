import * as z from 'zod/v4';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { fromManualMapping, llmsDefineManualMappings, llmsLabelUncurated } from '../../models.mappings';

// --- Vuto Model ID inference (auto-derived from _vutoKnownModels) ---
export type LlmsVutoModelId = typeof _vutoKnownModels[number]['idPrefix'];


// [Vuto] Models List API schema - observed at https://vuto.ai/v2/models (OpenAI-compatible shape).
// The list carries ids only, so capabilities and pricing come from the curated table below.
const _wireVutoModelItemSchema = z.object({
  id: z.string(), // only strictly required field
  object: z.string().nullish(),
  created: z.number().nullish(),
  owned_by: z.string().nullish(),
});


// Vuto 2 interfaces: chat, vision, reasoning, function calling, prompt caching
const _vuto2Interfaces = [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching];

// Vuto 2 thinking control: Off / On (unset = vendor default)
const _vuto2ParamSpecs: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
] as const;


/**
 * Vuto (vuto.ai) models.
 * - API docs: https://vuto.ai/developers
 * - pricing: https://vuto.ai/pricing
 * - updated: 2026-11-20
 */
const _vutoKnownModels = llmsDefineManualMappings([
  {
    idPrefix: 'vuto-2',
    label: 'Vuto 2',
    description: 'Vuto 2 by Vuto: chat, vision, reasoning and function calling, with prompt caching. 512K context.',
    contextWindow: 524288,
    maxCompletionTokens: 16384,
    interfaces: _vuto2Interfaces,
    parameterSpecs: _vuto2ParamSpecs,
    chatPrice: { input: 1.00, output: 4.00, cache: { read: 0.03 } }, // USD per 1M tokens
    pubDate: '20261120',
  },
]);


export function vutoModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {

  // tolerant top-level unwrap: accept a plain array or `{ data: [...] }`, else fall back to []
  let rawItems: unknown[] = [];
  if (Array.isArray(wireModels))
    rawItems = wireModels;
  else if (wireModels && typeof wireModels === 'object' && Array.isArray((wireModels as { data?: unknown[] }).data))
    rawItems = (wireModels as { data: unknown[] }).data;

  const descriptions: ModelDescriptionSchema[] = [];

  for (const rawItem of rawItems) {
    // per-item safeParse: one bad entry never crashes the rest
    const { data: model, error } = _wireVutoModelItemSchema.safeParse(rawItem);
    if (error || !model?.id) {
      if (error) console.warn('[DEV] vuto: skipping invalid model entry', z.prettifyError(error));
      continue;
    }

    // known models get full caps/pricing; unknown ids are uncurated (the list API discloses no capabilities)
    descriptions.push(fromManualMapping(_vutoKnownModels, model.id, model.created ?? undefined, undefined, {
      idPrefix: model.id,
      label: llmsLabelUncurated(model.id.replaceAll(/[_-]/g, ' ')),
      description: `New Vuto arrival '${model.id}', not yet curated - capabilities and context window unverified.`,
      contextWindow: null,
      // optimistic capability leeway for 0-day arrivals; rein in when cataloged
      interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
      hidden: false,
    }));
  }

  // sort into editorial display order (= _vutoKnownModels array order; unknown models sort at their family slot via prefix)
  const _rank = (id: string) => {
    const exact = _vutoKnownModels.findIndex(known => id === known.idPrefix);
    if (exact !== -1) return exact;
    const prefix = _vutoKnownModels.findIndex(known => id.startsWith(known.idPrefix));
    return prefix === -1 ? _vutoKnownModels.length : prefix;
  };
  return descriptions.sort((a, b) => _rank(a.id) - _rank(b.id) || a.id.localeCompare(b.id));
}
