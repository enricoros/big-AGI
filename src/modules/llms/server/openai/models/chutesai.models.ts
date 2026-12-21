import * as z from 'zod/v4';

import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { serverCapitalizeFirstLetter } from '~/server/wire';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';


/* <upkeep>
 * sources    llm.chutes.ai/v1/models
 * list       without a key, only the confidential-compute '-TEE' rows. 'created' is a per-instance re-stamp, not a date: it
 *            moved on most rows between two fetches 10 minutes apart
 * </upkeep> */


// --- ChutesAI Model ID inference (auto-derived from _chutesKnownModels) ---
export type LlmsChutesAIModelId = typeof _chutesKnownModels[number]['idPrefix'];


export function chutesAIHeuristic(hostname: string) {
  return hostname.includes('.chutes.ai');
}


// Only `id` is required, and an item that fails is skipped alone: some rows carry no modality, feature or context_length
// field, only max_model_len
const _wireChutesAIModelItemSchema = z.object({

  id: z.string(),
  object: z.string().nullish(),
  created: z.number().nullish(),
  owned_by: z.string().nullish(),
  root: z.string().nullish(),
  parent: z.string().nullish(),

  max_model_len: z.number().nullish(),   // legacy - prefer context_length
  context_length: z.number().nullish(),  // current field name
  max_output_length: z.number().nullish(),
  quantization: z.string().nullish(),
  premium: z.boolean().nullish(),
  confidential_compute: z.boolean().nullish(),

  input_modalities: z.array(z.string()).nullish(),   // ['text', 'image', 'video']
  output_modalities: z.array(z.string()).nullish(),  // ['text']
  supported_features: z.array(z.string()).nullish(), // ['json_mode', 'tools', 'structured_outputs', 'reasoning']

  // pricing: USD per million tokens (flat); legacy nested `price` is ignored
  pricing: z.object({
    prompt: z.number().nullish(),
    completion: z.number().nullish(),
    input_cache_read: z.number().nullish(),
  }).nullish(),
});

const _wireChutesAIListOutputSchema = z.object({
  object: z.string().nullish(),
  data: z.array(z.unknown()),
});

const _chutesKnownModels = llmsDefineManualMappings([]);

const _chutesDenyListContains: string[] = [] as const;


function _prettyModelId(id: string): string {
  // 'unsloth/Llama-3.2-1B-Instruct' => 'Unsloth · Llama 3.2 1B Instruct'
  return id
    .replaceAll(/[_-]/g, ' ')
    .replace('/', ' · ')
    .split(' ')
    .map(piece => {
      if (piece.match(/^\d+(\.\d+)*$/)) return piece;
      if (piece.toLowerCase() === 'ai') return 'AI';
      if (piece.toLowerCase() === 'v1' || piece.toLowerCase() === 'v2' || piece.toLowerCase() === 'v3') return piece.toUpperCase();
      return serverCapitalizeFirstLetter(piece);
    })
    .join(' ')
    .replace('Deepseek AI · DeepSeek', 'Deepseek AI · ')
    .trim();
}


export function chutesAIModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {

  // accepts `{ data: [...] }` or a plain array; anything else is an empty list
  let rawItems: unknown[] = [];
  try {
    if (Array.isArray(wireModels)) {
      rawItems = wireModels;
    } else if (wireModels && typeof wireModels === 'object') {
      const { data } = _wireChutesAIListOutputSchema.parse(wireModels);
      rawItems = Array.isArray(data) ? data : [];
    }
  } catch (err) {
    console.warn('[DEV] chutesAIModelsToModelDescriptions: top-level unwrap failed, returning empty list', err);
    return [];
  }

  const descriptions: ModelDescriptionSchema[] = [];

  for (const rawItem of rawItems) {
    const { data: model, error } = _wireChutesAIModelItemSchema.safeParse(rawItem);
    if (error || !model?.id) {
      if (error) console.warn('[DEV] chutesAI: skipping invalid model entry', z.prettifyError(error));
      continue;
    }

    if (_chutesDenyListContains.some(contains => model.id.includes(contains)))
      continue;

    // image and video generators would show as chat
    if (model.output_modalities?.length && !model.output_modalities.includes('text'))
      continue;

    try {
      const label = _prettyModelId(model.id);
      const ownerStr = model.owned_by ? serverCapitalizeFirstLetter(model.owned_by) : '';
      const quantStr = model.quantization ? ` (${model.quantization})` : '';
      const description = `${ownerStr || 'Model'}${quantStr} via ChutesAI.`;

      // API value or null, never a guess; no '[?]' marker: the output_modalities filter proves chat (llmsLabelUncurated)
      const contextWindow = model.context_length || model.max_model_len || null;
      const maxCompletionTokens = model.max_output_length || undefined;

      const inputMods = model.input_modalities || [];
      const features = model.supported_features || [];

      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (inputMods.includes('image'))
        interfaces.push(LLM_IF_OAI_Vision);
      if (features.includes('tools'))
        interfaces.push(LLM_IF_OAI_Fn);
      if (features.includes('structured_outputs') || features.includes('structured_output') || features.includes('json_mode'))
        interfaces.push(LLM_IF_OAI_Json);
      if (features.includes('reasoning'))
        interfaces.push(LLM_IF_OAI_Reasoning);

      // a price only when both prompt and completion are numbers: an unreported price is not 'free'
      const promptP = model.pricing?.prompt;
      const completionP = model.pricing?.completion;
      const cacheReadP = model.pricing?.input_cache_read;
      const hasValidPricing = typeof promptP === 'number' && Number.isFinite(promptP) && typeof completionP === 'number' && Number.isFinite(completionP);
      const hasValidCacheRead = typeof cacheReadP === 'number' && Number.isFinite(cacheReadP);

      if (hasValidCacheRead)
        interfaces.push(LLM_IF_OAI_PromptCaching);

      const chatPrice: ModelDescriptionSchema['chatPrice'] | undefined = hasValidPricing
        ? {
          input: promptP,
          output: completionP,
          ...(hasValidCacheRead && {
            cache: {
              read: cacheReadP,
            },
          }),
        }
        : undefined;

      descriptions.push(fromManualMapping(_chutesKnownModels, model.id, model.created ?? undefined, undefined, {
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        maxCompletionTokens,
        interfaces,
        chatPrice,
        hidden: false,
      }));
    } catch (err) {
      // one model's error never empties the list
      console.warn('[DEV] chutesAI: skipping model due to mapping error', model.id, err);
    }
  }

  // newest `created` first: refresh order, not age
  return descriptions.sort((a, b) => {
    if (a.created !== b.created)
      return (b.created || 0) - (a.created || 0);
    return a.id.localeCompare(b.id);
  });
}
