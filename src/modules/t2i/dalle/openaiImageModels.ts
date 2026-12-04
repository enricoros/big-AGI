import { formatModelsCost } from '~/common/util/costUtils';

import type { DalleImageQualityGI, DalleModelId, DalleModelSelection, DalleSizeGI } from '../t2i.types';
import { clampGPTImageQuality, isGPTImage25ModelId, isGPTImage26ModelId, resolveDalleModelId } from '../t2i.config';


export function openAIImageModelsGeneratorName(dalleModelSelection: DalleModelSelection) {
  const dalleModelId = resolveDalleModelId(dalleModelSelection);
  if (dalleModelId === 'gpt-image-2.6-flare') return 'GPT Image 2.6 Flare';
  if (dalleModelId === 'gpt-image-2.6-sunburst') return 'GPT Image 2.6 Sunburst';
  if (dalleModelId === 'gpt-image-2.5-flare') return 'GPT Image 2.5 Flare';
  if (dalleModelId === 'gpt-image-2.5-sunburst') return 'GPT Image 2.5 Sunburst';
  if (dalleModelId === 'gpt-image-2') return 'GPT Image 2';
  if (dalleModelId === 'gpt-image-1.5') return 'GPT Image 1.5';
  if (dalleModelId === 'gpt-image-1-mini') return 'GPT Image Mini';
  return 'OpenAI Image generator';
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
} as const satisfies Record<DalleModelId, { inputText: number, inputImage: number, outputImage: number }>;

/**
 * Output image tokens per quality and size - the billing basis for the GPT Image family (x outputImage price).
 * OpenAI only publishes the gpt-image-1 table; the 2.6, 2.5 and 2 rows are measured `usage.output_tokens`.
 * Each generation re-ladders: gpt-image-2 'medium' = gpt-image-2.5 'high', gpt-image-2 'high' = gpt-image-2.5 'max';
 * gpt-image-2.6 keeps the 2.5 ladder from 'high' up and spends about 4x at 'low' and 3x at 'medium'.
 */
type _GITokensBySize = Record<DalleSizeGI, number>; // [1024x1024, 1536x1024, 1024x1536]
const _giTok = (square: number, landscape: number, portrait: number): _GITokensBySize => ({ '1024x1024': square, '1536x1024': landscape, '1024x1536': portrait });
const GPT_IMAGE_OUTPUT_TOKENS: Record<'gpt-image-2.6' | 'gpt-image-2.5' | 'gpt-image-2' | 'gpt-image-1', Partial<Record<DalleImageQualityGI, _GITokensBySize>>> = {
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
export function openAIImageModelsPricing(modelId: DalleModelId, quality: DalleImageQualityGI, size: DalleSizeGI): string {

  // per-model quality tiers (e.g. gpt-image-1-mini is clamped below 'high', 'xhigh'/'max' are 2.5 and 2.6 only)
  const qualityGI = clampGPTImageQuality(modelId, quality);

  const tokensTable = GPT_IMAGE_OUTPUT_TOKENS[isGPTImage26ModelId(modelId) ? 'gpt-image-2.6' : isGPTImage25ModelId(modelId) ? 'gpt-image-2.5' : modelId === 'gpt-image-2' ? 'gpt-image-2' : 'gpt-image-1'];
  const outTokens = tokensTable[qualityGI]?.[size] ?? 0;
  if (!outTokens) {
    console.log('[DEV] No GPT Image token mapping for', modelId, qualityGI, size);
    return 'varies by size';
  }

  // gpt-image-1-mini pricing does not declare tokens, but seems to be off by 30%
  const scale = modelId === 'gpt-image-1-mini' ? 1.25 : 1.0;

  return formatModelsCost(scale * IMAGE_MODEL_PRICING[modelId].outputImage * outTokens / 1_000_000);
}