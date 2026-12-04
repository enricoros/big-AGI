/**
 * T2I image generation client - the images of one engine.
 *
 * Turns the engine's settings into vendor requests, resolves the engine's access, and runs the requests in
 * parallel. A request makes up to `count` images where the vendor allows it, else one, and the batch fans out;
 * the batch fails only when every request fails.
 *
 * Route: browser-direct when the access says so (`clientSideFetch`: Direct Connection on the AI service), else the
 * server route. Direct, the images never pass through our server and no server timeout applies.
 */

import type { AixParts_InlineImagePart } from '~/modules/aix/server/api/aix.wiretypes';
import type { DGeminiServiceSettings } from '~/modules/llms/vendors/gemini/gemini.vendor';
import type { GeminiAccessSchema } from '~/modules/llms/server/gemini/gemini.access';
import type { OpenAIAccessSchema } from '~/modules/llms/server/openai/openai.access';
import { findServiceAccessOrThrow } from '~/modules/llms/vendors/vendor.helpers';

import { apiStream } from '~/common/util/trpc.client';

// IMPORTANT: Import TYPE (!)
import type { T2iCreateImageOutput, T2IWire_ImageGenerate_Input } from './protocol/imageGenerate.wiretypes';
import type { DT2IEngineAny, T2iGenerateOptions } from './t2i.types';
import { clampGPTImageQuality, resolveDalleModelId, resolveOpenRouterImageModelId } from './t2i.config';
import { geminiImageResolveForGeneration } from './gemini/geminiImageModels';


export async function t2iImageGenerateForEngine(
  engine: DT2IEngineAny,
  prompt: string,
  aixInlineImageParts: AixParts_InlineImagePart[],
  count: number,
  { t2iContextName, agiProfilePic, abortSignal }: T2iGenerateOptions,
): Promise<T2iCreateImageOutput[]> {

  // NOTE: access is resolved per vendor case on purpose - future engines (system-provided, api-key) carry their own
  const serviceId = engine.credentials.type === 'llms-service' && engine.credentials.serviceId;
  if (!serviceId)
    throw new Error(`No Model service configured for ${engine.label}`);

  switch (engine.vendorType) {

    case 'azure':
    case 'openai': {
      const access = findServiceAccessOrThrow<{}, OpenAIAccessSchema>(serviceId).transportAccess;
      const modelVendor = engine.vendorType;

      let { dalleSizeGI, dalleQualityGI, dalleOutputFormatGI } = engine.profile;
      const { dalleBackgroundGI, dalleOutputCompressionGI, dalleModerationGI } = engine.profile;
      let dalleModelId = resolveDalleModelId(engine.profile.dalleModelId);

      // [special] Profile pic generation mode: force a cheap model, square, low resolution, low quality
      if (agiProfilePic) {
        const onOpenAI = modelVendor === 'openai'; // gpt-image-1-mini leaves OpenAI on 2026-12-01; Azure keeps it into 2027
        dalleModelId = onOpenAI ? 'gpt-image-2.5-flare' : 'gpt-image-1-mini';
        dalleSizeGI = '1024x1024'; // square
        dalleQualityGI = onOpenAI ? 'low' : 'medium'; // we're rescaling to 256x256 anyway - 2.5-flare low is $0.006, 1-mini medium is $0.011
      }

      // [Azure, 2025-11-18] WebP is not supported
      if (modelVendor === 'azure' && dalleOutputFormatGI === 'webp')
        dalleOutputFormatGI = 'png';

      // the GPT Image family accepts n up to 10
      return await _runRequestsOrThrow('OpenAI', _batches(count, 10, imageCount => ({
        api: 'openai',
        access,
        generationConfig: {
          model: dalleModelId,
          prompt: prompt.slice(0, 32000 - 1), // GPT Image family accepts much longer prompts
          count: imageCount,
          size: dalleSizeGI,
          quality: clampGPTImageQuality(dalleModelId, dalleQualityGI), // per-model tiers: the API 400s on unsupported ones
          background: dalleBackgroundGI,
          output_format: dalleOutputFormatGI,
          output_compression: dalleOutputCompressionGI,
          moderation: dalleModerationGI,
        },
        ...(aixInlineImageParts?.length && { editConfig: { inputImages: aixInlineImageParts } }),
        t2iContextName,
      })), abortSignal);
    }

    case 'localai': {
      if (aixInlineImageParts?.length)
        throw new Error('Image editing is only supported for GPT Image models');

      // [LocalAI, 2025-11-18] the default model 'stablediffusion', 'dreamshaper' for 'gpt-image-1-mini'; no dynamic model selection yet
      const access = findServiceAccessOrThrow<{}, OpenAIAccessSchema>(serviceId).transportAccess;
      const dalleModelId = agiProfilePic ? 'gpt-image-1-mini' : resolveDalleModelId(engine.profile.dalleModelId);
      const dalleSizeGI = agiProfilePic ? '1024x1024' : engine.profile.dalleSizeGI;
      return await _runRequestsOrThrow('OpenAI', _batches(count, 10, imageCount => ({
        api: 'localai',
        access,
        generationConfig: {
          model: dalleModelId === 'gpt-image-1-mini' ? 'dreamshaper' : 'stablediffusion',
          prompt,
          count: imageCount,
          // [LocalAI] size mapping - FIXME! - TEMP CODE
          size: dalleSizeGI === '1024x1024' ? '512x512'
            : dalleSizeGI === '1024x1536' ? '256x256'
              : '1024x1024',
        },
        t2iContextName,
      })), abortSignal);
    }

    case 'openrouter': {
      if (aixInlineImageParts?.length)
        throw new Error('Image transformation is not yet available with OpenRouter. Please use an OpenAI or Gemini service instead.');

      // most OpenRouter image models cap n at 1 (all Gemini/FLUX/MAI/Riverflow models): one image per request
      const access = findServiceAccessOrThrow<{}, OpenAIAccessSchema>(serviceId).transportAccess;
      const model = resolveOpenRouterImageModelId(engine.profile.imageModelId);
      return await _runRequestsOrThrow('OpenRouter', _batches(count, 1, () => ({
        api: 'openrouter',
        access,
        generationConfig: { model, prompt, count: 1 },
        t2iContextName,
      })), abortSignal);
    }

    case 'googleai': {
      const access = findServiceAccessOrThrow<DGeminiServiceSettings, GeminiAccessSchema>(serviceId).transportAccess;

      // resolve the model and the profile options it accepts
      const { model, aspectRatio, imageSize } = geminiImageResolveForGeneration(serviceId, engine.profile);

      // [special] Profile pic generation mode: square, smallest size the model offers (we're rescaling to 256x256 anyway)
      const generationConfig = {
        model: model.modelRef,
        prompt,
        ...(agiProfilePic ? {
          ...(model.aspectRatios.includes('1:1') && { aspectRatio: '1:1' as const }),
          ...(model.imageSizes.length && { imageSize: model.imageSizes[0] }),
        } : {
          ...(aspectRatio && { aspectRatio }),
          ...(imageSize && { imageSize }),
        }),
      };

      // one image per request
      const images = await _runRequestsOrThrow('Gemini', _batches(count, 1, () => ({
        api: 'gemini',
        access,
        generationConfig,
        ...(aixInlineImageParts?.length && { editConfig: { inputImages: aixInlineImageParts } }),
        t2iContextName,
      })), abortSignal);
      return images.map(image => ({ ...image, generatorName: model.label })); // painter = model label (see t2iIsPainterName)
    }

    default:
      const _exhaustiveCheck: never = engine;
      throw new Error('Unknown T2I engine');
  }
}


// -- private --

// cached dynamic import of the core, for the direct path: out of the main bundle until used
let _t2iCoreModule: typeof import('./protocol/imageGenerate.core') | null = null;

async function _getT2ICoreModule() {
  if (!_t2iCoreModule)
    _t2iCoreModule = await import('./protocol/imageGenerate.core');
  return _t2iCoreModule;
}

/** Runs the requests in parallel; throws only when all fail, preserving an abort. */
async function _runRequestsOrThrow(vendorName: string, requests: T2IWire_ImageGenerate_Input[], abortSignal: AbortSignal | undefined): Promise<T2iCreateImageOutput[]> {
  const results = await Promise.allSettled(requests.map(request => _runRequest(request, abortSignal)));

  if (results.every(result => result.status === 'rejected')) {
    const reasons = results.map(result => (result as PromiseRejectedResult).reason as any); // TRPCClientError<TRPCErrorShape>, or Error

    // re-throw an abort as is, to preserve its nature
    if (reasons[0]?.name === 'AbortError')
      throw reasons[0];

    const errorMessages = reasons.map(reason => reason?.shape?.message || reason?.message || '').filter(Boolean).join(', ');
    throw new Error(`${vendorName} image generation: ${errorMessages || 'Unknown error'}`);
  }

  return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
}

async function _runRequest(request: T2IWire_ImageGenerate_Input, abortSignal: AbortSignal | undefined): Promise<T2iCreateImageOutput[]> {
  _throwIfAborted(abortSignal);

  // the server route streams heartbeats while waiting for the images; direct, the same core runs here
  const operations = !request.access.clientSideFetch
    ? await apiStream.t2i.imageGenerate.mutate(request, { signal: abortSignal })
    : (await _getT2ICoreModule()).t2iImageGenerateCore(request, abortSignal);

  const images: T2iCreateImageOutput[] = [];
  try {
    for await (const op of operations) {
      _throwIfAborted(abortSignal);
      if (op.p === 'createImage')
        images.push(op.image);
    }
  } catch (error: any) {
    _throwIfAborted(abortSignal, error);
    throw error; // non-abort errors
  }
  _throwIfAborted(abortSignal); // direct, the core ends quietly on an abort
  return images;
}

function _throwIfAborted(abortSignal: AbortSignal | undefined, error?: any) {
  if (abortSignal?.aborted ||
    error?.name === 'AbortError' ||
    error?.message?.includes('aborted') ||
    error?.message?.includes('BodyStreamBuffer was aborted')) {
    const abortError = new Error('Image generation was cancelled');
    abortError.name = 'AbortError';
    throw abortError;
  }
}

/** Splits `count` images into requests of up to `maxPerRequest` images each. */
function _batches<T extends T2IWire_ImageGenerate_Input>(count: number, maxPerRequest: number, makeRequest: (imageCount: number) => T): T[] {
  return Array.from({ length: Math.ceil(count / maxPerRequest) }, (_, i) => makeRequest(Math.min(maxPerRequest, count - i * maxPerRequest)));
}
