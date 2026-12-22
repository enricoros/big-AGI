import * as z from 'zod/v4';

import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { serverCapitalizeFirstLetter } from '~/server/wire';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';


/* <upkeep>
 * sources    llm.chutes.ai/v1/models describes each model, prices included; api.chutes.ai/chutes/<chute_id> adds dated price
 *            rules. Effort levels are not listed: chutes.ai/news has them for GLM-5.3, chutes.ai/docs/inference/reasoning
 *            documents chat_template_kwargs.thinking for the models with a toggle
 * list       without a key, every chute that api.chutes.ai/chutes/ shows as public and hot. Two kinds of rows:
 *            confidential_compute true, the '-TEE' ids, run on Chutes; false, with owned_by 'chutes' and no quantization, run
 *            on an external backend. 'created' is the listing date on the second kind, and is re-stamped every few minutes on
 *            the first. 'root' is the weights that are served
 * alive      needs a key: without one any id, known or not, is a 401
 * followers  no vendor of its own: an OpenAI service on llm.chutes.ai, and the _openaiCompat bucket of llms.defs.manifest.ts.
 *            Dates in _chutesCurated follow the creator's file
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

// What the listing lacks, by id: the release date of the weights, as in the creator's file, and effort levels
const _chutesCurated: Record<string, Pick<ModelDescriptionSchema, 'pubDate' | 'parameterSpecs'>> = {
  'deepseek-ai/DeepSeek-V4-Pro-0813': { pubDate: '20260813' },
  'deepseek-ai/DeepSeek-V4.1-Flash-1017': { pubDate: '20261017' },
  'deepseek-ai/DeepSeek-V4.1-Flash-1214-TEE': { pubDate: '20261214' },
  'google/gemma-4-26B-A4B-it-TEE': { pubDate: '20260402' },
  'google/gemma-4-31B-turbo-TEE': { pubDate: '20260402' },
  'moonshotai/Kimi-K2.7-Code': { pubDate: '20260612' },
  'moonshotai/Kimi-K3-TEE': { pubDate: '20260716' },
  'Qwen/Qwen3.5-27B-TEE': { pubDate: '20260225' },
  'Qwen/Qwen3.8-2.4T-A95B': { pubDate: '20260812' },
  'Qwen/Qwen3.8-27B-TEE': { pubDate: '20260814' },
  'Qwen/Qwen3.8-Max-0902': { pubDate: '20260902' },
  'Qwen/Qwen4-35B-A3B-TEE': { pubDate: '20261204' },
  'Qwen/Qwen4-Max': { pubDate: '20261116' },
  'zai-org/GLM-5.1-TEE': { pubDate: '20260407' },
  'zai-org/GLM-5.2-Fast': { pubDate: '20260616' },
  'zai-org/GLM-5.2-TEE': { pubDate: '20260616' },
  // levels as Chutes documents them for its own endpoint, not measured by us; it always thinks
  'zai-org/GLM-5.3': { pubDate: '20260814', parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['low', 'high', 'max'] }] },
};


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
    .replace('Deepseek AI · DeepSeek ', 'Deepseek AI · ')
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
      // where it runs is a privacy matter, and the weights are named when they are not the ones in the id
      const description = [
        model.confidential_compute === true ? 'Runs in a TEE (confidential compute) on Chutes.'
          : model.confidential_compute === false ? 'Served through Chutes, outside a TEE.'
            : 'Served through Chutes.',
        model.root && model.root !== model.id.replace(/-TEE$/, '') ? `Weights: ${model.root}.` : '',
        model.quantization ? `Precision: ${model.quantization}.` : '',
      ].filter(Boolean).join(' ');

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
              read: Math.round(cacheReadP * 1e6) / 1e6, // off the float noise of the list
            },
          }),
        }
        : undefined;

      descriptions.push(fromManualMapping(_chutesKnownModels, model.id, model.confidential_compute ? undefined : model.created ?? undefined, undefined, { // not a date on TEE rows, see <upkeep>
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        maxCompletionTokens,
        interfaces,
        chatPrice,
        ..._chutesCurated[model.id],
        hidden: false,
      }));
    } catch (err) {
      // one model's error never empties the list
      console.warn('[DEV] chutesAI: skipping model due to mapping error', model.id, err);
    }
  }

  // creator ascending, newest release first within; undated ids last
  return descriptions.sort((a, b) =>
    a.id.split('/')[0].localeCompare(b.id.split('/')[0])
    || (b.pubDate || '').localeCompare(a.pubDate || '')
    || a.id.localeCompare(b.id),
  );
}
