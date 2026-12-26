import * as z from 'zod/v4';

import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { serverCapitalizeFirstLetter } from '~/server/wire';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { formatPubDate, fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';


/* <upkeep>
 * sources    GET https://neurorouters.com/api/v1/models (requires Bearer key). Docs: https://neurorouters.com/docs
 * keys       NEUROROUTERS_API_KEY (starts with 'nr_')
 * list       OpenAI-compatible list format using provider/model slugs (e.g. 'openai/gpt-4o-mini', 'anthropic/claude-sonnet-4.6').
 *            Optional extended fields (name, description, context_length, max_output_tokens, architecture, supported_parameters,
 *            type) are consumed when present and omitted safely otherwise.
 * </upkeep> */


const _wireNeuroRoutersModelItemSchema = z.object({
  id: z.string(),
  object: z.string().nullish(),
  created: z.number().nullish(),
  owned_by: z.string().nullish(),
  name: z.string().nullish(),
  description: z.string().nullish(),
  type: z.string().nullish(),
  context_length: z.number().nullish(),
  max_output_tokens: z.number().nullish(),
  architecture: z.object({
    input_modalities: z.array(z.string()).nullish(),
    output_modalities: z.array(z.string()).nullish(),
  }).nullish(),
  supported_parameters: z.array(z.string()).nullish(),
});

const _knownNeuroRoutersModels = llmsDefineManualMappings([]);

// Display order for leading model creator prefixes
const _nrFamilyOrder = [
  'anthropic/', 'openai/', 'google/', 'deepseek/', 'x-ai/', 'meta/', 'meta-llama/',
  'moonshotai/', 'z-ai/', 'qwen/', 'mistralai/', 'cohere/', 'amazon/', 'perplexity/',
  'minimax/', 'nvidia/', 'microsoft/', 'nousresearch/',
] as const;

// Obvious non-chat model prefixes or substrings (embeddings, image/video/audio generation, moderation, rerank)
const _nrNonChatDenyMatches: readonly string[] = [
  'black-forest-labs/',
  'sourceful/riverflow',
  'seedance',
  'embed',
  'rerank',
  'whisper',
  'tts',
  'dall-e',
  'imagen',
  'sora',
  'veo',
  'lyria',
  'transcribe',
  'moderation',
];

// Multimodal vision families (lowercased model id substrings)
const _nrVisionMatches: readonly string[] = [
  'vision', '-vl', 'pixtral', 'llava',
  'gpt-4o', 'gpt-4.1', 'gpt-5', 'gpt-6', 'o3', 'o4',
  'claude-', 'gemini-', 'gemma-3', 'gemma-4',
  'llama-4', 'grok-4', 'kimi-k2.6', 'kimi-k2.7', 'kimi-k3',
];

// Reasoning families (lowercased model id substrings)
const _nrReasoningMatches: readonly string[] = [
  'o1', 'o3', 'o4', 'deepseek-r1', 'reasoner', 'thinking', 'qwq',
];

const _nrProviderPrettyNames: Record<string, string> = {
  'anthropic': 'Anthropic',
  'openai': 'OpenAI',
  'google': 'Google',
  'deepseek': 'DeepSeek',
  'x-ai': 'xAI',
  'meta': 'Meta',
  'meta-llama': 'Meta',
  'mistralai': 'Mistral',
  'moonshotai': 'Moonshot',
  'z-ai': 'Z.ai',
  'qwen': 'Qwen',
  'cohere': 'Cohere',
  'amazon': 'Amazon',
  'perplexity': 'Perplexity',
  'minimax': 'MiniMax',
  'nvidia': 'NVIDIA',
  'microsoft': 'Microsoft',
  'nousresearch': 'Nous Research',
};

const _nrTokenPrettyNames: Record<string, string> = {
  'gpt': 'GPT',
  'glm': 'GLM',
  'vl': 'VL',
  'oss': 'OSS',
  'ocr': 'OCR',
  'ai': 'AI',
};

function _nrPrettyLabel(modelId: string, apiName?: string | null): string {
  if (apiName?.trim())
    return apiName.trim();

  const slashIdx = modelId.indexOf('/');
  const providerSlug = slashIdx > 0 ? modelId.slice(0, slashIdx) : '';
  const modelSlug = slashIdx > 0 ? modelId.slice(slashIdx + 1) : modelId;

  const prettyModel = modelSlug
    .replaceAll(/[_-]/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(token => _nrTokenPrettyNames[token.toLowerCase()] || serverCapitalizeFirstLetter(token))
    .join(' ');

  if (!providerSlug)
    return prettyModel || modelId;

  const prettyProvider = _nrProviderPrettyNames[providerSlug.toLowerCase()]
    || providerSlug.split(/[-_]/).map(serverCapitalizeFirstLetter).join(' ');
  return `${prettyProvider} · ${prettyModel}`;
}

function _nrFamilyRank(modelId: string): number {
  const lc = modelId.toLowerCase();
  const idx = _nrFamilyOrder.findIndex(prefix => lc.startsWith(prefix));
  return idx === -1 ? _nrFamilyOrder.length : idx;
}

export function neuroRoutersModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  let rawItems: unknown[] = [];
  if (Array.isArray(wireModels))
    rawItems = wireModels;
  else if (wireModels && typeof wireModels === 'object' && Array.isArray((wireModels as { data?: unknown[] }).data))
    rawItems = (wireModels as { data: unknown[] }).data;

  const descriptions: ModelDescriptionSchema[] = [];

  for (const rawItem of rawItems) {
    const { data: model, error } = _wireNeuroRoutersModelItemSchema.safeParse(rawItem);
    if (error || !model?.id) {
      if (error) console.warn('[DEV] neurorouters: skipping invalid model entry', z.prettifyError(error));
      continue;
    }

    // Filter out non-chat endpoints when advertised by type or output modalities
    if (model.type && model.type.toLowerCase() !== 'chat')
      continue;
    const outputModalities = model.architecture?.output_modalities;
    if (outputModalities?.length && !outputModalities.includes('text'))
      continue;

    const lcId = model.id.toLowerCase();
    if (_nrNonChatDenyMatches.some(match => lcId.includes(match)))
      continue;

    // Infer capabilities from optional API metadata and conservative id heuristics
    const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn];
    if (model.architecture?.input_modalities?.includes('image') || _nrVisionMatches.some(match => lcId.includes(match)))
      interfaces.push(LLM_IF_OAI_Vision);
    if (
      model.supported_parameters?.includes('reasoning')
      || model.supported_parameters?.includes('reasoning_effort')
      || _nrReasoningMatches.some(match => lcId.includes(match))
    )
      interfaces.push(LLM_IF_OAI_Reasoning);
    if (
      model.supported_parameters?.includes('response_format')
      || model.supported_parameters?.includes('structured_outputs')
    )
      interfaces.push(LLM_IF_OAI_Json);

    const created = typeof model.created === 'number' && model.created > 0 ? model.created : undefined;
    const contextWindow = typeof model.context_length === 'number' && model.context_length > 0 ? model.context_length : null;
    const maxCompletionTokens = typeof model.max_output_tokens === 'number' && model.max_output_tokens > 0 ? model.max_output_tokens : undefined;

    const description = fromManualMapping(_knownNeuroRoutersModels, model.id, created, undefined, {
      idPrefix: model.id,
      label: _nrPrettyLabel(model.id, model.name),
      description: model.description?.trim() || `NeuroRouters model (${model.id})`,
      contextWindow,
      ...(maxCompletionTokens ? { maxCompletionTokens } : {}),
      interfaces,
      hidden: false,
    });

    if (description.pubDate === undefined && created)
      description.pubDate = formatPubDate(created);

    descriptions.push(description);
  }

  return descriptions.sort((a, b) => {
    const rankDiff = _nrFamilyRank(a.id) - _nrFamilyRank(b.id);
    if (rankDiff !== 0)
      return rankDiff;
    if ((a.created ?? 0) !== (b.created ?? 0))
      return (b.created ?? 0) - (a.created ?? 0);
    return a.id.localeCompare(b.id);
  });
}
