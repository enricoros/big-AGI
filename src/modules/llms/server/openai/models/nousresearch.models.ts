import { LLM_IF_ANT_PromptCaching, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { openRouterModelFamilySortFn, openRouterModelToModelDescription } from './openrouter.models';


/* <upkeep>
 * sources    GET inference-api.nousresearch.com/v1/models, in OpenRouter's schema. portal.nousresearch.com/models shows the same
 *            prices next to the list price. No OpenAPI and no parameter reference
 * keys       NOUS_API_KEY, pay as you go: API keys never draw on the Portal subscription
 * list       public, so it proves nothing about the key. We curate no rows: the OpenRouter mapper describes them, and this file
 *            corrects what differs on Nous. Three kinds of entry: OpenRouter's catalog resold (response ids 'gen-...'), models
 *            routed directly by Nous (no `links`, no `endpoints`, some fields of the OpenRouter schema missing, flat prices where
 *            the '~...-latest' twin quotes long-context tiers), and embeddings, which OpenRouter's own list leaves out
 * fields     not read: `pricing.original`, the price before a promotion (`prompt` is the one to pay); `frontier`, undocumented;
 *            `endpoints`; `synthesizedFreeVariant`
 * suffixes   ':batch' is dropped by the mapper, ':tee' is an enclave host, ':US' a US host at its own price
 * alive      an unknown or retired id answers 404, each with its own text, before the key is checked: no credit needed. 401 is
 *            one text for no key, a wrong key and an empty balance, on free models too. It does not prove that the upstream
 *            still serves a resold id: OpenRouter 404s some that both list (google/gemini-2.5-pro-preview)
 * wire       the plain 'openai' dialect, so what only the 'openrouter' dialect sends is a dead control here and is stripped
 * Hermes     retired here in Sep 2026: the namespace is empty
 * followers  none; openrouter.models.ts is upstream of this file, and a change there changes these rows
 * </upkeep> */


export function nousResearchHeuristic(hostname: string): boolean {
  return hostname.includes('.nousresearch.com');
}


/** Drop non-chat endpoints: embeddings (voyage/bge/e5/...) declare output_modalities ['embeddings'].
 * Entries with EMPTY output_modalities are the direct-routed chat models - kept. */
function _nousIsChatModel(wireModel: any): boolean {
  const outputs = wireModel?.architecture?.output_modalities;
  return !Array.isArray(outputs) || !outputs.length || outputs.includes('text');
}

/** Fill the OpenRouter-schema-required fields that Nous omits on direct-routed entries. */
function _nousNormalizeWireModel(wireModel: any): any {
  return {
    per_request_limits: null,
    ...wireModel,
    description: wireModel?.description ?? '',
    context_length: wireModel?.context_length ?? 4096,
    architecture: {
      modality: 'text->text',
      input_modalities: ['text'],
      output_modalities: ['text'],
      tokenizer: 'Other',
      instruct_type: null,
      ...wireModel?.architecture,
    },
    top_provider: {
      context_length: wireModel?.context_length ?? null,
      max_completion_tokens: null,
      ...wireModel?.top_provider,
    },
  };
}

// parameterSpecs that only the 'openrouter' dialect can emit - dead or throwing under the 'openai' dialect: every
// OpenRouter-own parameter (the 'llmVndOrt' prefix, filtered below) plus the tunneled Anthropic and Gemini thinking budgets,
// the Gemini image options and the Responses-only reasoning mode. Gemini effort stays: it goes out as plain `reasoning_effort`
const _nousDroppedParamIds: string[] = [
  'llmVndAntThinkingBudget',
  'llmVndGeminiThinkingBudget',
  'llmVndGeminiAspectRatio',
  'llmVndGeminiImageSize',
  'llmVndOaiReasoningMode',
];

/** Adapt an OpenRouter-mapped description to the plain 'openai' request dialect. */
function _nousAdaptToOpenAIDialect(model: ModelDescriptionSchema): ModelDescriptionSchema {

  let parameterSpecs = model.parameterSpecs?.filter(p => !p.paramId.startsWith('llmVndOrt') && !_nousDroppedParamIds.includes(p.paramId));

  // the 'openai' dialect throws on 'ultrafast', which is Responses-only
  parameterSpecs = parameterSpecs?.map(p => p.paramId !== 'llmVndOaiServiceTier' || !p.enumValues?.includes('ultrafast') ? p
    : { ...p, enumValues: p.enumValues.filter(v => v !== 'ultrafast') });

  // Gemma does not think by default, and 'minimal' turns thinking on, as much as 'high' does (probed through OpenRouter)
  if (model.id.startsWith('google/gemma-'))
    parameterSpecs = parameterSpecs?.map(p => p.paramId !== 'llmVndGemEffort' ? p : { ...p, enumValues: ['high'] });

  // Hermes runs on Nous' own vLLM backend, which ignores `reasoning_effort` (probe-verified: 'high'
  // and 'none' both no-op) - drop the effort control there; hybrid reasoning stays prompt-triggered.
  // Inert since the Hermes retirement - kept for a relist.
  // Everywhere else the control works: OpenRouter translates `reasoning_effort` upstream even for
  // models whose supported_parameters don't list it (probe-verified on qwen3.6-plus).
  if (model.id.startsWith('nousresearch/'))
    parameterSpecs = parameterSpecs?.filter(p => p.paramId !== 'llmVndMiscEffort' && p.paramId !== 'llmVndOaiEffort');
  const droppedAntThinking = !!model.parameterSpecs?.some(p => p.paramId === 'llmVndAntThinkingBudget');
  // Anthropic effort goes out as plain `reasoning_effort`, honored on adaptive-thinking models (probe: Opus 5.5 'max'
  // spends 3-4x the reasoning tokens of 'low'); budget-thinking models ignore it, so it goes with the budget
  if (droppedAntThinking)
    parameterSpecs = parameterSpecs?.filter(p => p.paramId !== 'llmVndAntEffort');

  let interfaces = model.interfaces;
  // Anthropic budget-thinking models degrade to their non-thinking base form (no way to enable thinking
  // through this dialect - probe-verified: reasoning_effort is silently ignored); adaptive-thinking models
  // (no budget param) keep the reasoning tag
  if (droppedAntThinking)
    interfaces = interfaces.filter(i => i !== LLM_IF_OAI_Reasoning);
  // cache breakpoints can't be stamped through the 'openai' dialect - downgrade to the informational tag
  // (upstream auto-caching still reads back via prompt_tokens_details)
  if (interfaces.includes(LLM_IF_ANT_PromptCaching))
    interfaces = interfaces.map(i => i === LLM_IF_ANT_PromptCaching ? LLM_IF_OAI_PromptCaching : i)
      .filter((i, idx, arr) => arr.indexOf(i) === idx);

  return { ...model, interfaces, parameterSpecs };
}

export function nousResearchModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  const wireList = (wireModels as any)?.data;
  if (!Array.isArray(wireList)) return [];
  return wireList
    .filter(_nousIsChatModel)
    .map(_nousNormalizeWireModel)
    .sort(openRouterModelFamilySortFn)
    .map(openRouterModelToModelDescription) // also drops the ':batch' twins and resolves the '~...-latest' aliases
    .filter((desc): desc is ModelDescriptionSchema => !!desc)
    .map(_nousAdaptToOpenAIDialect);
}
