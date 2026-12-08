import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import type { DModelParameterValue } from '~/common/stores/llms/llms.parameters';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { wireInferenceNetListOutputSchema, type WireInferenceNetModel } from '../wiretypes/inferencenet.wiretypes';


export function inferenceNetHeuristic(hostname: string): boolean {
  return hostname.includes('api.inference.net');
}


const _inferenceNetEffortLevels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly DModelParameterValue<'llmVndOaiEffort'>[];

function _inferenceNetIsEffortLevel(level: string): level is (typeof _inferenceNetEffortLevels)[number] {
  return _inferenceNetEffortLevels.some(known => known === level);
}

function _inferenceNetIsChatModel(model: WireInferenceNetModel): boolean {
  if (model.output_modalities && !model.output_modalities.includes('text'))
    return false;
  if (model.supported_endpoints && !model.supported_endpoints.includes('chat'))
    return false;
  return true;
}

export function inferenceNetModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  return wireInferenceNetListOutputSchema.parse(wireModels).data

    .filter(_inferenceNetIsChatModel)

    .map((model: WireInferenceNetModel): ModelDescriptionSchema => {
      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (model.input_modalities?.includes('image'))
        interfaces.push(LLM_IF_OAI_Vision);
      if (model.supports_tools)
        interfaces.push(LLM_IF_OAI_Fn);

      const parameterSpecs: ModelDescriptionSchema['parameterSpecs'] = [];
      const effortLevels = model.reasoning_efforts?.filter(_inferenceNetIsEffortLevel) ?? [];
      if (effortLevels.length) {
        interfaces.push(LLM_IF_OAI_Reasoning);
        if (effortLevels.length === model.reasoning_efforts?.length)
          parameterSpecs.push({ paramId: 'llmVndOaiEffort', enumValues: effortLevels });
      }

      const perM = (perToken: string | null | undefined) => Math.round(parseFloat(perToken ?? '') * 1_000_000 * 1e6) / 1e6;
      const inputPriceM = perM(model.pricing?.prompt);
      const outputPriceM = perM(model.pricing?.completion);
      const cacheReadM = perM(model.pricing?.input_cache_read);
      if (Number.isFinite(cacheReadM) && cacheReadM > 0)
        interfaces.push(LLM_IF_OAI_PromptCaching);

      const chatPrice: ModelDescriptionSchema['chatPrice'] = (Number.isFinite(inputPriceM) && Number.isFinite(outputPriceM)) ? {
        input: inputPriceM,
        output: outputPriceM,
        ...(Number.isFinite(cacheReadM) && cacheReadM > 0 ? { cache: { read: cacheReadM } } : {}),
      } : undefined;

      const maxCompletionTokens = model.max_completion_tokens ?? model.max_output_tokens ?? undefined;

      return {
        id: model.id,
        label: model.name || model.id,
        created: model.created || 0,
        updated: model.created || 0,
        description: model.description || '',
        contextWindow: model.context_length || null,
        interfaces,
        ...(parameterSpecs.length ? { parameterSpecs } : {}),
        ...(maxCompletionTokens ? { maxCompletionTokens } : {}),
        ...(chatPrice ? { chatPrice } : {}),
      };
    })

    .sort((a, b) => a.id.localeCompare(b.id));
}
