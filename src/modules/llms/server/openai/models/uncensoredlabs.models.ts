import * as z from 'zod/v4';

import type { DModelParameterValue } from '~/common/stores/llms/llms.parameters';
import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';


// configuration
// [UncensoredLabs, 2026-12-06] OpenAI-compatible API on https://uncensoredlabs.dev (base URL https://uncensoredlabs.dev/v1).
// GET /v1/models is public and describes each model (display name, context/output caps, capabilities, reasoning effort ladder,
// and nano-USD per-million-token pricing including cached input). No manual curation needed; no '[?]' marker because the
// capabilities filter characterizes chat models.
// Note: live chat completions / reasoning_effort behavior has not been probed with a key here; listing fields verified
// against live GET https://uncensoredlabs.dev/v1/models on 2026-12-06.


export function uncensoredLabsHeuristic(urlOrHost: string): boolean {
  if (!urlOrHost)
    return false;
  try {
    const host = new URL(urlOrHost.startsWith('http') ? urlOrHost : `https://${urlOrHost}`).hostname.toLowerCase();
    return host === 'uncensoredlabs.dev' || host.endsWith('.uncensoredlabs.dev');
  } catch {
    return false;
  }
}


// only `id` is required: a field the catalog drops must not empty the service
const _wireUncensoredLabsModelSchema = z.object({
  id: z.string(),                                    // e.g. 'deepseek-v4.1-flash-1017-abliterated'
  name: z.string().nullish(),                        // display name, e.g. 'DeepSeek V4.1 Flash 1017 Abliterated'
  owned_by: z.string().nullish(),                    // e.g. 'DeepSeek', 'Moonshot', 'Zhipu AI', 'Qwen', 'MiniMax'
  classification: z.string().nullish(),              // 'standard' | 'abliterated'
  description: z.string().nullish(),                 // e.g. 'Abliterated model weights.'
  context_length: z.number().nullish(),              // e.g. 1048576
  max_output_tokens: z.number().nullish(),           // e.g. 131072
  pricing: z.object({
    input_nano_per_million: z.union([z.string(), z.number()]).nullish(),
    cached_nano_per_million: z.union([z.string(), z.number()]).nullish(),
    output_nano_per_million: z.union([z.string(), z.number()]).nullish(),
  }).nullish(),
  capabilities: z.array(z.string()).nullish(),       // 'text' | 'streaming' | 'tools' | 'images'
  reasoning_efforts: z.array(z.string()).nullish(),  // e.g. ['none', 'low', 'high', 'max'] or ['low', 'high', 'max']
  status: z.string().nullish(),                      // 'available'
});

const _wireUncensoredLabsListOutputSchema = z.object({
  data: z.array(_wireUncensoredLabsModelSchema),
});


// The levels of llmVndOaiEffort a listing can name, in canonical display order.
// Wire-wise these map to `reasoning_effort` on the 'openai' dialect.
const _uncensoredLabsEffortLevels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly DModelParameterValue<'llmVndOaiEffort'>[];

function _uncensoredLabsEffortSpecs(efforts: string[] | null | undefined): ModelDescriptionSchema['parameterSpecs'] {
  if (!efforts?.length)
    return undefined;
  const unique = new Set(efforts);
  const levels = _uncensoredLabsEffortLevels.filter(level => unique.has(level));
  // an unrecognized level means we do not know the full ladder: omit rather than publish a truncated one
  if (levels.length !== unique.size)
    return undefined;
  // a model that only lists 'none' has no reasoning control to expose
  if (levels.length === 1 && levels[0] === 'none')
    return undefined;
  return levels.length ? [{ paramId: 'llmVndOaiEffort', enumValues: levels }] : undefined;
}

function _nanoPerMillionToUsdPerMillion(nano: string | number | null | undefined): number | undefined {
  if (nano === null || nano === undefined || nano === '')
    return undefined;
  const val = typeof nano === 'number' ? nano : Number(nano);
  if (!Number.isFinite(val) || val < 0)
    return undefined;
  // nano-USD per 1M tokens -> USD per 1M tokens (1 USD = 1e9 nano-USD)
  return Math.round(val) / 1_000_000_000;
}


export function uncensoredLabsModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  return _wireUncensoredLabsListOutputSchema.parse(wireModels).data

    // chat models only: keep rows that omit capabilities, or include 'text'
    .filter(model => !model.capabilities?.length || model.capabilities.includes('text'))

    // listing order kept (grouped by model family on the server)
    .map((model): ModelDescriptionSchema => {
      const capabilities = model.capabilities || [];
      const efforts = model.reasoning_efforts || [];
      const isUnavailable = !!model.status && model.status !== 'available';

      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (capabilities.includes('images') || capabilities.includes('vision'))
        interfaces.push(LLM_IF_OAI_Vision);
      if (capabilities.includes('tools'))
        interfaces.push(LLM_IF_OAI_Fn);
      if (capabilities.includes('reasoning') || efforts.some(e => e !== 'none'))
        interfaces.push(LLM_IF_OAI_Reasoning);

      const parameterSpecs = _uncensoredLabsEffortSpecs(model.reasoning_efforts);

      // pricing: nano-USD per 1M tokens -> USD per 1M tokens
      const inputPriceM = _nanoPerMillionToUsdPerMillion(model.pricing?.input_nano_per_million);
      const outputPriceM = _nanoPerMillionToUsdPerMillion(model.pricing?.output_nano_per_million);
      const cacheReadM = _nanoPerMillionToUsdPerMillion(model.pricing?.cached_nano_per_million);
      let chatPrice: ModelDescriptionSchema['chatPrice'];
      if (inputPriceM !== undefined && outputPriceM !== undefined) {
        if (inputPriceM === 0 && outputPriceM === 0) {
          chatPrice = { input: 'free', output: 'free' };
        } else {
          chatPrice = {
            input: inputPriceM,
            output: outputPriceM,
            ...(cacheReadM !== undefined && cacheReadM > 0 ? { cache: { read: cacheReadM } } : {}),
          };
        }
      }
      if (chatPrice?.cache)
        interfaces.push(LLM_IF_OAI_PromptCaching);

      const description = model.description || (model.owned_by ? `${model.owned_by} model served by UncensoredLabs.` : '');
      const contextWindow = model.context_length && model.context_length > 0 ? Math.round(model.context_length) : null;
      const maxCompletionTokens = model.max_output_tokens && model.max_output_tokens > 0 ? Math.round(model.max_output_tokens) : undefined;

      return {
        id: model.id,
        label: model.name || model.id,
        description,
        contextWindow,
        interfaces,
        ...(parameterSpecs ? { parameterSpecs } : {}),
        ...(maxCompletionTokens ? { maxCompletionTokens } : {}),
        ...(chatPrice ? { chatPrice } : {}),
        ...(isUnavailable ? { hidden: true } : {}),
      };
    });
}
