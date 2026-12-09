import { modelPickOrAuto } from '~/common/util/modelPickUtils';


// NOTE: starter set of image generation models available through the OpenRouter
//       dedicated image API (POST /api/v1/images). The full list is at
//       https://openrouter.ai/models?fmt=cards&output_modalities=image
//       All ids verified live against GET /api/v1/images/models on 2026-12-08 (68 models
//       available); dynamic listing via that endpoint should replace this list eventually.
//       The first entry is Auto; a pick removed here resolves as Auto (openRouterImageResolveModel).

export const OPENROUTER_IMAGE_MODELS: { value: string, label: string }[] = [
  { value: 'google/gemini-nano-banana-3', label: 'Nano Banana 3' }, // through OpenRouter: 1K/2K/4K only, no transparency, upscale or masks
  { value: 'google/gemini-3-pro-image', label: 'Gemini 3 Pro Image (Nano Banana Pro)' },
  { value: 'google/gemini-nano-banana-2.1', label: 'Nano Banana 2.1' },
  { value: 'google/gemini-3.1-flash-lite-image', label: 'Nano Banana 2 Lite' },
  { value: 'google/gemini-3.1-flash-image', label: 'Gemini 3.1 Flash Image' }, // deprecated (no shutdown date) -> Nano Banana 2.1
  { value: 'openai/gpt-image-2.5-flare', label: 'GPT Image 2.5 Flare' },
  { value: 'black-forest-labs/flux.2-max', label: 'FLUX.2 Max' },
  { value: 'black-forest-labs/flux.2-pro', label: 'FLUX.2 Pro' },
  { value: 'bytedance-seed/seedream-4.5', label: 'Seedream 4.5' },
  { value: 'microsoft/mai-image-2.7', label: 'MAI Image 2.7' },
  { value: 'recraft/recraft-v4', label: 'Recraft V4' },
  { value: 'sourceful/riverflow-v2.5-pro', label: 'Riverflow V2.5 Pro' },
];

export const OPENROUTER_IMAGE_MODEL_IDS: readonly string[] = OPENROUTER_IMAGE_MODELS.map(m => m.value);

/**
 * Resolve the actual OpenRouter image model to use
 * @param selection - User's selection (unset = auto = first model in the list; a pick no longer listed resolves as auto too)
 * @returns The concrete model ID to use
 */
export function openRouterImageResolveModel(selection: string | undefined): string {
  return modelPickOrAuto(selection, OPENROUTER_IMAGE_MODEL_IDS) ?? OPENROUTER_IMAGE_MODEL_IDS[0];
}

export function openRouterImageModelLabel(modelId: string | undefined): string {
  const resolved = openRouterImageResolveModel(modelId);
  return OPENROUTER_IMAGE_MODELS.find(m => m.value === resolved)?.label || resolved;
}
