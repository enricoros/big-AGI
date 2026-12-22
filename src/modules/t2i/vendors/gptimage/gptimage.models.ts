import type { FormChipModelLabels } from '~/common/components/forms/FormChipModelControl';
import { formatModelsCost } from '~/common/util/costUtils';
import { modelPickOrAuto } from '~/common/util/modelPickUtils';

import type { DT2IProfileGPTImage, DT2IVendorType, GPTImageModelId, GPTImageQuality, GPTImageSize } from '../../t2i.types';


/** The GPT Image models each vendor serves, most capable first; a pick its vendor no longer lists resolves as Auto. */
export const GPT_IMAGE_MODELS: Readonly<Record<GPTImageVendorType, readonly GPTImageModelId[]>> = {
  't2i-openai': ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', ...(Date.now() < Date.parse('2027-02-10') ? ['gpt-image-2'] as const : [])], // gpt-image-2 leaves OpenAI on 2027-02-10
  't2i-azure': ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2', 'gpt-image-1.5', 'gpt-image-1-mini'],
};

export type GPTImageVendorType = Extract<DT2IVendorType, 't2i-openai' | 't2i-azure'>;

/** What each unset GPT Image setting means, filled in per request. */
export const GPT_IMAGE_AUTO = {
  model: 'gpt-image-2.6-flare', // the faster of the two 2.6; same cost as 2.5 from 'high' up, more below
  size: '1024x1024',
  quality: 'high',
  background: 'auto',
  outputFormat: 'webp',
  outputCompression: 100,
  moderation: 'low',
} as const satisfies Required<DT2IProfileGPTImage>;

/** The model a GPT Image engine runs: its pick, else Auto - a pick its vendor no longer lists resolves as Auto too. */
export function gptImageResolveModel(model: string | undefined, vendorType: GPTImageVendorType): GPTImageModelId {
  return modelPickOrAuto(model, GPT_IMAGE_MODELS[vendorType]) ?? GPT_IMAGE_AUTO.model;
}

/** gpt-image-2.5 (flare, sunburst): 'xhigh' and 'max' quality tiers, arbitrary sizes (not exposed yet) */
export function gptImageIs25(modelId: GPTImageModelId): boolean {
  return modelId === 'gpt-image-2.5-flare' || modelId === 'gpt-image-2.5-sunburst';
}

/** gpt-image-2.6 (flare, sunburst): the 2.5 quality tiers, more output tokens at 'low' and 'medium' */
export function gptImageIs26(modelId: GPTImageModelId): boolean {
  return modelId === 'gpt-image-2.6-flare' || modelId === 'gpt-image-2.6-sunburst';
}

/**
 * Clamp a GPT Image quality to what the model accepts - the API returns 400 otherwise.
 * Verified 2026-09-09: 'xhigh'/'max' rejected by gpt-image-2 and older; gpt-image-1-mini has no 'high'.
 */
export function gptImageClampQuality(modelId: GPTImageModelId, quality: GPTImageQuality): GPTImageQuality {
  if ((quality === 'xhigh' || quality === 'max') && !gptImageIs25(modelId) && !gptImageIs26(modelId))
    quality = 'high'; // not a return: the mini has no 'high' either
  if (quality === 'high' && modelId === 'gpt-image-1-mini')
    return 'medium';
  return quality;
}


/** Model labels - also the painter names stored on generated images (see t2iIsPainterName): keep them stable. */
export const GPT_IMAGE_MODEL_LABELS: FormChipModelLabels<GPTImageModelId> = {
  'gpt-image-2.6-flare': { label: 'GPT Image 2.6 Flare' },
  'gpt-image-2.6-sunburst': { label: 'GPT Image 2.6 Sunburst', description: 'Detailed work, slower' },
  'gpt-image-2.5-flare': { label: 'GPT Image 2.5 Flare' },
  'gpt-image-2.5-sunburst': { label: 'GPT Image 2.5 Sunburst', description: 'Edit precision, slower' },
  'gpt-image-2': { label: 'GPT Image 2', description: 'Leaves OpenAI on Feb 10, Azure on Mar 1' },
  'gpt-image-1.5': { label: 'GPT Image 1.5', description: 'Leaves Azure on Mar 1, 2027' },
  'gpt-image-1-mini': { label: 'GPT Image Mini', description: 'Leaves Azure on Mar 1, 2027' },
};

/** Painter name of a GPT Image engine: the label of the model it runs. */
export function gptImageModelLabel(model: string | undefined, vendorType: GPTImageVendorType): string {
  return GPT_IMAGE_MODEL_LABELS[gptImageResolveModel(model, vendorType)].label;
}

/**
 * Pricing data for the GPT Image family, per $1M tokens. Source: https://platform.openai.com/docs/pricing
 * Cached-input discounts exist (gpt-image-2.6/2.5/2/1.5: $2/img $1.25/txt, gpt-image-1-mini: $0.25/img $0.20/txt)
 * but are not tracked here yet - add when the usage field is wired up.
 */
const IMAGE_MODEL_PRICING = {
  'gpt-image-2.6-flare':    { inputText: 5.00, inputImage:  8.00, outputImage: 30.00 },
  'gpt-image-2.6-sunburst': { inputText: 5.00, inputImage:  8.00, outputImage: 30.00 },
  'gpt-image-2.5-flare':    { inputText: 5.00, inputImage:  8.00, outputImage: 30.00 },
  'gpt-image-2.5-sunburst': { inputText: 5.00, inputImage:  8.00, outputImage: 30.00 },
  'gpt-image-2':            { inputText: 5.00, inputImage:  8.00, outputImage: 30.00 },
  'gpt-image-1.5':          { inputText: 5.00, inputImage:  8.00, outputImage: 32.00 },
  'gpt-image-1-mini':       { inputText: 2.00, inputImage:  2.50, outputImage:  8.00 },
} as const satisfies Record<GPTImageModelId, { inputText: number, inputImage: number, outputImage: number }>;

/**
 * Output image tokens per quality and size - the billing basis for the GPT Image family (x outputImage price).
 * OpenAI only publishes the gpt-image-1 table; the 2.6, 2.5 and 2 rows are measured `usage.output_tokens`.
 * Each generation re-ladders: gpt-image-2 'medium' = gpt-image-2.5 'high', gpt-image-2 'high' = gpt-image-2.5 'max';
 * gpt-image-2.6 keeps the 2.5 ladder from 'high' up and spends about 4x at 'low' and 3x at 'medium'.
 */
type _GITokensBySize = Record<GPTImageSize, number>; // [1024x1024, 1536x1024, 1024x1536]
const _giTok = (square: number, landscape: number, portrait: number): _GITokensBySize => ({ '1024x1024': square, '1536x1024': landscape, '1024x1536': portrait });
const GPT_IMAGE_OUTPUT_TOKENS: Record<'gpt-image-2.6' | 'gpt-image-2.5' | 'gpt-image-2' | 'gpt-image-1', Partial<Record<GPTImageQuality, _GITokensBySize>>> = {
  'gpt-image-2.6': { // flare; sunburst bills the same, within 2% at 'high' (1756, 1372)
    low: _giTok(824, 664, 664),
    medium: _giTok(1449, 1132, 1132),
    high: _giTok(1758, 1353, 1353),
    xhigh: _giTok(3122, 2459, 2459),
    max: _giTok(7024, 5488, 5488),
  },
  'gpt-image-2.5': { // flare and sunburst bill the same
    low: _giTok(196, 158, 158),
    medium: _giTok(439, 343, 343),
    high: _giTok(1756, 1372, 1372),
    xhigh: _giTok(3122, 2459, 2459),
    max: _giTok(7024, 5488, 5488),
  },
  'gpt-image-2': {
    low: _giTok(196, 158, 158),
    medium: _giTok(1756, 1372, 1372),
    high: _giTok(7024, 5488, 5488),
  },
  'gpt-image-1': { // the published gpt-image-1 table, used for 1.5 and mini
    low: _giTok(272, 400, 408),
    medium: _giTok(1056, 1568, 1584),
    high: _giTok(4160, 6208, 6240),
  },
};

/** Estimated output-image cost for one image, from the measured token table and the per-model output price. */
export function gptImagePricing(modelId: GPTImageModelId, quality: GPTImageQuality, size: GPTImageSize): string {

  // per-model quality tiers (e.g. gpt-image-1-mini is clamped below 'high', 'xhigh'/'max' are 2.5 and 2.6 only)
  const qualityGI = gptImageClampQuality(modelId, quality);

  const tokensTable = GPT_IMAGE_OUTPUT_TOKENS[gptImageIs26(modelId) ? 'gpt-image-2.6' : gptImageIs25(modelId) ? 'gpt-image-2.5' : modelId === 'gpt-image-2' ? 'gpt-image-2' : 'gpt-image-1'];
  const outTokens = tokensTable[qualityGI]?.[size] ?? 0;
  if (!outTokens) {
    console.log('[DEV] No GPT Image token mapping for', modelId, qualityGI, size);
    return 'varies by size';
  }

  // gpt-image-1-mini pricing does not declare tokens, but seems to be off by 30%
  const scale = modelId === 'gpt-image-1-mini' ? 1.25 : 1.0;

  return formatModelsCost(scale * IMAGE_MODEL_PRICING[modelId].outputImage * outTokens / 1_000_000);
}