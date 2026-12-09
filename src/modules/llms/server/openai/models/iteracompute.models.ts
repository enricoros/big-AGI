import type { DModelParameterValue } from '~/common/stores/llms/llms.parameters';
import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { llmsHostnameMatches } from '../../../shared/llm.isomorphic';

import { wireIteraComputeListOutputSchema, type WireIteraComputeModel } from '../wiretypes/iteracompute.wiretypes';


// [IteraCompute, 2026-12-07] Multi-model gateway at https://api.iteracompute.com/v1.
// GET /v1/models is public and lists chat, image, video, speech and realtime routes.
// Models declaring gateway_endpoints without /v1/chat/completions are media-only and excluded from chat pickers.

export function iteracomputeHeuristic(hostname: string): boolean {
  return llmsHostnameMatches(hostname, 'api.iteracompute.com');
}


const _iteracomputeEffortLevels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly DModelParameterValue<'llmVndOaiEffort'>[];

function _iteracomputeEffortSpecs(reasoning: WireIteraComputeModel['reasoning']): ModelDescriptionSchema['parameterSpecs'] {
  const listed = reasoning?.supported_efforts ?? [];
  const levels = _iteracomputeEffortLevels.filter(level => listed.includes(level));
  if (!levels.length || levels.length !== listed.length)
    return undefined;
  const enumValues = [...(reasoning?.supports_enable_disable ? ['none' as const] : []), ...levels];
  return enumValues.length ? [{ paramId: 'llmVndOaiEffort', enumValues }] : undefined;
}


function _iteracomputeIsChatModel(model: WireIteraComputeModel): boolean {
  const features = model.model_disclosure?.model_parameters?.features;
  if (features?.streaming === false)
    return false;
  const endpoints = model.model_disclosure?.request_contract?.gateway_endpoints;
  if (endpoints?.length && !endpoints.includes('/v1/chat/completions'))
    return false;
  return true;
}


function _iteracomputeLabel(id: string): string {
  if (id === 'Auto')
    return 'IteraCompute Auto';
  const slash = id.indexOf('/');
  const raw = (slash >= 0 ? id.slice(slash + 1) : id).replace(/(?<=\d)-(?=\d)/g, '.');
  return raw
    .split('-')
    .map(part => {
      if (/^gpt$/i.test(part)) return 'GPT';
      if (/^glm$/i.test(part)) return 'GLM';
      if (/^v\d/i.test(part)) return part.toUpperCase();
      if (/^deepseek$/i.test(part)) return 'DeepSeek';
      if (/^minimax$/i.test(part)) return 'MiniMax';
      if (/^qwen/i.test(part)) return 'Qwen' + part.slice(4);
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
}


function _parseUsdPerM(raw: string | null | undefined): number | undefined {
  if (raw === null || raw === undefined || !raw.trim())
    return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}


function _iteracomputeChatPrice(model: WireIteraComputeModel): ModelDescriptionSchema['chatPrice'] {
  if (model.is_free)
    return { input: 'free', output: 'free' };
  const input = _parseUsdPerM(model.pricing?.input);
  const output = _parseUsdPerM(model.pricing?.output);
  if (input === undefined || output === undefined)
    return undefined;
  const cacheRead = _parseUsdPerM(model.pricing?.cached_input);
  const cacheWrite = _parseUsdPerM(model.pricing?.cache_write);
  return {
    input,
    output,
    ...(cacheRead !== undefined ? {
      cache: {
        read: cacheRead,
        ...(cacheWrite !== undefined ? { write: cacheWrite } : {}),
      },
    } : {}),
  };
}


export function iteracomputeModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  return wireIteraComputeListOutputSchema.parse(wireModels).data
    .filter(_iteracomputeIsChatModel)
    .map((model): ModelDescriptionSchema => {
      const limits = model.model_disclosure?.model_parameters?.limits;
      const features = model.model_disclosure?.model_parameters?.features;

      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (features?.vision)
        interfaces.push(LLM_IF_OAI_Vision);
      if (features?.tools)
        interfaces.push(LLM_IF_OAI_Fn);
      if (features?.reasoning || model.reasoning?.supported)
        interfaces.push(LLM_IF_OAI_Reasoning);

      const parameterSpecs = _iteracomputeEffortSpecs(model.reasoning);
      const contextWindow = model.context_window ?? limits?.context_tokens ?? null;
      const maxCompletionTokens = model.max_output_tokens ?? limits?.max_output_tokens ?? undefined;
      const chatPrice = _iteracomputeChatPrice(model);
      const vendor = model.model_disclosure?.vendor;
      const description = model.id === 'Auto'
        ? 'Automatic model router via IteraCompute.'
        : vendor ? `${vendor} model via IteraCompute.` : 'Model served via IteraCompute.';

      return {
        id: model.id,
        label: _iteracomputeLabel(model.id),
        ...(model.created ? { created: model.created, updated: model.created } : {}),
        description,
        contextWindow,
        interfaces,
        ...(parameterSpecs ? { parameterSpecs } : {}),
        ...(maxCompletionTokens ? { maxCompletionTokens } : {}),
        ...(chatPrice ? { chatPrice } : {}),
      };
    });
}
