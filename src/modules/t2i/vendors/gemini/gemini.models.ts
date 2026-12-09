import * as React from 'react';

import type { DModelsServiceId } from '~/common/stores/llms/llms.service.types';
import type { LlmsGeminiModelId } from '~/modules/llms/server/gemini/gemini.models';
import { DLLM, isLLMVisible, LLM_IF_Outputs_Image } from '~/common/stores/llms/llms.types';
import { DModelParameterRegistry, DModelParameterSpec } from '~/common/stores/llms/llms.parameters';
import { llmsStoreState, useModelsStore } from '~/common/stores/llms/store-llms';

import type { DT2IProfileGemini, GeminiImageAspectRatio, GeminiImageBackground, GeminiImageSize } from '../../t2i.types';


// Nano Banana 3 alone takes a background (the others 400): an image engine feature, so it is kept here and not in
// its chat definition
const GEMINI_NB3_MODEL_REF = 'models/gemini-nano-banana-3' satisfies LlmsGeminiModelId;
const GEMINI_NB3_BACKGROUNDS: readonly GeminiImageBackground[] = ['transparent', 'opaque'];

// fallback when the linked service has no image-output models loaded
const GEMINI_IMAGE_FALLBACK: GeminiImageModel = {
  modelRef: GEMINI_NB3_MODEL_REF,
  label: 'Nano Banana 3',
  aspectRatios: DModelParameterRegistry.llmVndGeminiAspectRatio.values,
  imageSizes: ['1K', '2K', '4K'],
  backgrounds: GEMINI_NB3_BACKGROUNDS,
};

/** An image-output model of a Gemini service, with the options its definition allows. An empty list: the model does not take that option. */
export interface GeminiImageModel {
  modelRef: string; // vendor model id, e.g. 'models/gemini-nano-banana-3'
  label: string;
  aspectRatios: readonly GeminiImageAspectRatio[];
  imageSizes: readonly GeminiImageSize[]; // empty: fixed size
  backgrounds: readonly GeminiImageBackground[]; // empty: no transparency
}


/**
 * The service's image-output models (Nano Banana family), in the service's model order; with no linked service
 * (an own-key engine), those of any Gemini service. Hidden models are kept only when selected, so a superseded
 * selection still shows.
 */
function _geminiImageModels(llms: readonly DLLM[], serviceId: DModelsServiceId | null, selectedRef: string | undefined): GeminiImageModel[] {
  const models: GeminiImageModel[] = [];
  for (const llm of llms) {
    if ((serviceId ? llm.sId !== serviceId : llm.vId !== 'googleai') || !llm.interfaces.includes(LLM_IF_Outputs_Image)) continue;
    const modelRef = llm.initialParameters?.llmRef;
    if (!modelRef || models.some(m => m.modelRef === modelRef)) continue; // skip variants
    if (!isLLMVisible(llm) && modelRef !== selectedRef) continue;

    const arSpec = llm.parameterSpecs.find((s): s is DModelParameterSpec<'llmVndGeminiAspectRatio'> => s.paramId === 'llmVndGeminiAspectRatio');
    const sizeSpec = llm.parameterSpecs.find((s): s is DModelParameterSpec<'llmVndGeminiImageSize'> => s.paramId === 'llmVndGeminiImageSize');
    models.push({
      modelRef,
      label: llm.label,
      aspectRatios: !arSpec ? [] : arSpec.enumValues ?? DModelParameterRegistry.llmVndGeminiAspectRatio.values,
      imageSizes: !sizeSpec ? [] : sizeSpec.enumValues ?? DModelParameterRegistry.llmVndGeminiImageSize.values,
      backgrounds: modelRef === GEMINI_NB3_MODEL_REF ? GEMINI_NB3_BACKGROUNDS : [],
    });
  }
  return models;
}

function _resolve(models: GeminiImageModel[], selectedRef: string | undefined): GeminiImageModel {
  return (selectedRef ? models.find(m => m.modelRef === selectedRef) : models[0]) ?? models[0] ?? GEMINI_IMAGE_FALLBACK;
}


/** Generation-time resolution: the model to call and the profile options it accepts (unsupported ones dropped). */
export function geminiImageResolve(serviceId: DModelsServiceId | null, profile: DT2IProfileGemini) {
  const model = _resolve(_geminiImageModels(llmsStoreState().llms, serviceId, profile.model), profile.model);
  return {
    model,
    aspectRatio: profile.aspectRatio && model.aspectRatios.includes(profile.aspectRatio) ? profile.aspectRatio : undefined,
    imageSize: profile.imageSize && model.imageSizes.includes(profile.imageSize) ? profile.imageSize : undefined,
    background: profile.background && model.backgrounds.includes(profile.background) ? profile.background : undefined,
  };
}

/** Painter name for a profile, from any loaded Gemini model with that ref. */
export function geminiImageModelLabel(model: string | undefined): string {
  if (!model) return 'Nano Banana';
  const llm = llmsStoreState().llms.find(m => m.vId === 'googleai' && m.initialParameters?.llmRef === model);
  return llm?.label ?? model.replace(/^models\//, '');
}

/** UI: the service's image models and the resolved (selected or auto) one. */
export function useGeminiImageModels(serviceId: DModelsServiceId | null, selectedRef: string | undefined) {
  const llms = useModelsStore(state => state.llms);
  return React.useMemo(() => {
    const models = _geminiImageModels(llms, serviceId, selectedRef);
    return { models, resolved: _resolve(models, selectedRef) };
  }, [llms, selectedRef, serviceId]);
}
