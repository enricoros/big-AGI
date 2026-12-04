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
import type { GeminiAccessSchema } from '~/modules/llms/server/gemini/gemini.access';
import type { OpenAIAccessSchema } from '~/modules/llms/server/openai/openai.access';
import { findModelVendor } from '~/modules/llms/vendors/vendors.registry';
import { findServiceAccessOrThrow } from '~/modules/llms/vendors/vendor.helpers';

import { apiStream } from '~/common/util/trpc.client';

// IMPORTANT: Import TYPE (!)
import type { T2iCreateImageOutput, T2IWire_ImageGenerate_Input } from './protocol/imageGenerate.wiretypes';
import type { DT2IEngineAny, T2iGenerateOptions } from './t2i.types';
import { geminiImageResolve } from './vendors/gemini/gemini.models';
import { GPT_IMAGE_AUTO, gptImageClampQuality, gptImageResolveModel } from './vendors/gptimage/gptimage.models';
import { LOCALAI_IMAGE_AUTO } from './vendors/localai/localai.models';
import { openRouterImageResolveModel } from './vendors/openrouter/openrouter.models';
import { t2iFindVendor } from './vendors/vendors.registry';


export async function t2iImageGenerateForEngine(
  engine: DT2IEngineAny,
  prompt: string,
  aixInlineImageParts: AixParts_InlineImagePart[],
  count: number,
  { t2iContextName, agiProfilePic, abortSignal }: T2iGenerateOptions,
): Promise<T2iCreateImageOutput[]> {

  // the linked service, when there is one (Gemini lists its image models from it)
  const serviceId = engine.credentials.type === 'llms-service' ? engine.credentials.serviceId : null;

  switch (engine.vendorType) {

    case 't2i-azure':
    case 't2i-openai': {
      const access = _engineAccessOrThrow<OpenAIAccessSchema>(engine);

      // the picks over the Auto values
      let { size, quality, outputFormat } = { ...GPT_IMAGE_AUTO, ...engine.profile };
      const { background, outputCompression, moderation } = { ...GPT_IMAGE_AUTO, ...engine.profile };
      let model = gptImageResolveModel(engine.profile.model);

      // [special] Profile pic generation mode: force a cheap model, square, low resolution, low quality
      if (agiProfilePic) {
        const onOpenAI = engine.vendorType === 't2i-openai'; // gpt-image-1-mini leaves OpenAI on 2026-12-01; Azure keeps it into 2027
        model = onOpenAI ? 'gpt-image-2.5-flare' : 'gpt-image-1-mini';
        size = '1024x1024'; // square
        quality = onOpenAI ? 'low' : 'medium'; // we're rescaling to 256x256 anyway - 2.5-flare low is $0.006, 1-mini medium is $0.011
      }

      // [Azure, 2025-11-18] WebP is not supported
      if (engine.vendorType === 't2i-azure' && outputFormat === 'webp')
        outputFormat = 'png';

      // the GPT Image family accepts n up to 10
      return await _runRequestsOrThrow('OpenAI', _batches(count, 10, imageCount => ({
        api: 'openai',
        access,
        generationConfig: {
          model,
          prompt: prompt.slice(0, 32000 - 1), // GPT Image family accepts much longer prompts
          count: imageCount,
          size,
          quality: gptImageClampQuality(model, quality), // per-model tiers: the API 400s on unsupported ones
          background,
          output_format: outputFormat,
          output_compression: outputCompression,
          moderation,
        },
        ...(aixInlineImageParts?.length && { editConfig: { inputImages: aixInlineImageParts } }),
        t2iContextName,
      })), abortSignal);
    }

    case 't2i-localai': {
      if (aixInlineImageParts?.length)
        throw new Error('Image editing is only supported for GPT Image models');

      const access = _engineAccessOrThrow<OpenAIAccessSchema>(engine);
      const { model, size } = { ...LOCALAI_IMAGE_AUTO, ...engine.profile };
      return await _runRequestsOrThrow('LocalAI', _batches(count, 10, imageCount => ({
        api: 'localai',
        access,
        generationConfig: { model: model.trim() || LOCALAI_IMAGE_AUTO.model, prompt, count: imageCount, size },
        t2iContextName,
      })), abortSignal);
    }

    case 't2i-openrouter': {
      if (aixInlineImageParts?.length)
        throw new Error('Image transformation is not yet available with OpenRouter. Please use an OpenAI or Gemini service instead.');

      // most OpenRouter image models cap n at 1 (all Gemini/FLUX/MAI/Riverflow models): one image per request
      const access = _engineAccessOrThrow<OpenAIAccessSchema>(engine);
      const model = openRouterImageResolveModel(engine.profile.model);
      return await _runRequestsOrThrow('OpenRouter', _batches(count, 1, () => ({
        api: 'openrouter',
        access,
        generationConfig: { model, prompt, count: 1 },
        t2iContextName,
      })), abortSignal);
    }

    case 't2i-googleai': {
      const access = _engineAccessOrThrow<GeminiAccessSchema>(engine);

      // resolve the model and the profile options it accepts
      const { model, aspectRatio, imageSize } = geminiImageResolve(serviceId, engine.profile);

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

/**
 * The engine's access: a linked AI service's own, or the one an AI service of the same vendor would have with the
 * engine's key - built by that vendor's getTransportAccess, so host rules and the direct flag live in one place.
 */
function _engineAccessOrThrow<TAccess>(engine: DT2IEngineAny): TAccess {
  const { credentials } = engine;
  if (credentials.type === 'llms-service')
    return findServiceAccessOrThrow<{}, TAccess>(credentials.serviceId).transportAccess;

  const vendor = t2iFindVendor(engine.vendorType);
  const llmVendor = findModelVendor<object, TAccess>(vendor?.llmVendorId);
  if (!vendor?.ownKey || !llmVendor)
    throw new Error(`No credentials for ${engine.label}`);
  return llmVendor.getTransportAccess(vendor.ownKey.toServiceSetup(credentials));
}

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
