import type { OpenAIWire_API_Models_List } from '~/modules/aix/server/dispatch/wiretypes/openai.wiretypes';

import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';

// --- FastAPI Model ID inference (auto-derived from _fastAPIKnownModels) ---
export type LlmsFastAPIModelId = typeof _fastAPIKnownModels[number]['idPrefix'];


const _fastAPIKnownModels = llmsDefineManualMappings([]);

const _fastAPIDenyListContains: string[] = [] as const;


export function fastAPIHeuristic(models: OpenAIWire_API_Models_List.Model[]) {
  if (!models.length) return false;
  return models.some(model => model.owned_by === 'fastchat');
}

export function fastAPIModels(models: OpenAIWire_API_Models_List.Model[]): ModelDescriptionSchema[] {
  return models
    .filter((model) => !_fastAPIDenyListContains.some(contains => model.id.includes(contains)))
    .map((model): ModelDescriptionSchema => {

      const label = model.id;
      const description = 'FastAPI model. No additional information is provided by the API (capabilities, context window size, parameters, etc.).';
      const contextWindow = null;
      // the list tells nothing: every model is taken as a chat model with images and functions, so that the UI does not warn
      // ahead; some will not support them
      const interfaces: DModelInterfaceV1[] = [
        LLM_IF_OAI_Chat,
        LLM_IF_OAI_Vision,
        LLM_IF_OAI_Fn,
      ];

      return fromManualMapping(_fastAPIKnownModels, model.id, model.created, undefined, {
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        interfaces,
        hidden: false,
      });

    });
}
