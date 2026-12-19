import { modelPickOrAuto } from '~/common/util/modelPickUtils';


// ImagineArt's own text-to-image models, from its public catalog (GET https://api.imagine.art/v1/models,
// checked 2026-12-20). The catalog also carries partner models and edit/upscale models; this engine
// offers the ImagineArt models that take a prompt alone. The first entry is Auto; a pick removed here
// resolves as Auto (imagineArtImageResolveModel).

export const IMAGINEART_IMAGE_MODELS: { value: string, label: string, aspectRatios: readonly string[] }[] = [
  { value: 'imagineart-2.0', label: 'ImagineArt 2.0', aspectRatios: ['1:1', '9:16', '16:9', '4:3', '3:4', '2:3', '3:2', '21:9', '4:5', '5:4'] },
  { value: 'imagineart-1.5-pro', label: 'ImagineArt 1.5 Pro', aspectRatios: ['1:1', '9:16', '16:9', '4:3', '3:4', '1:3', '3:1', '2:3', '3:2'] },
  { value: 'imagineart-1.5', label: 'ImagineArt 1.5', aspectRatios: ['1:1', '9:16', '16:9', '4:3', '3:4', '1:3', '3:1', '2:3', '3:2'] },
];

export const IMAGINEART_IMAGE_MODEL_IDS: readonly string[] = IMAGINEART_IMAGE_MODELS.map(m => m.value);

/** Every aspect ratio any of the models takes - the wire schema's bound; the client drops a pick the model does not take. */
export const IMAGINEART_ASPECT_RATIOS = ['1:1', '9:16', '16:9', '4:3', '3:4', '2:3', '3:2', '21:9', '4:5', '5:4', '1:3', '3:1'] as const;
export type ImagineArtAspectRatio = typeof IMAGINEART_ASPECT_RATIOS[number];

export function imagineArtImageResolveModel(selection: string | undefined): string {
  return modelPickOrAuto(selection, IMAGINEART_IMAGE_MODEL_IDS) ?? IMAGINEART_IMAGE_MODEL_IDS[0];
}

export function imagineArtImageModelLabel(modelId: string | undefined): string {
  const resolved = imagineArtImageResolveModel(modelId);
  return IMAGINEART_IMAGE_MODELS.find(m => m.value === resolved)?.label || resolved;
}

/** The aspect ratios of the resolved model, for the settings panel. */
export function imagineArtAspectRatios(modelId: string | undefined): readonly string[] {
  const resolved = imagineArtImageResolveModel(modelId);
  return IMAGINEART_IMAGE_MODELS.find(m => m.value === resolved)?.aspectRatios ?? IMAGINEART_IMAGE_MODELS[0].aspectRatios;
}

/** A picked aspect ratio, dropped when the resolved model does not take it (the API rejects unknown inputs). */
export function imagineArtResolveAspectRatio(modelId: string | undefined, aspectRatio: string | undefined): ImagineArtAspectRatio | undefined {
  return aspectRatio && imagineArtAspectRatios(modelId).includes(aspectRatio) ? aspectRatio as ImagineArtAspectRatio : undefined;
}
