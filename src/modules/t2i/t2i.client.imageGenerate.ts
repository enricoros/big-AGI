/**
 * T2I image generation client - the images of one engine.
 *
 * Turns the engine's settings into vendor requests (t2iImageGenerateRequests), resolves the engine's access, and runs
 * the requests in parallel. A request makes up to `count` images where the vendor allows it, else one, and the batch fans out;
 * the batch fails only when every request fails.
 *
 * Route: browser-direct when the access says so (`clientSideFetch`: Direct Connection on the AI service), else the
 * server route. Direct, the images never pass through our server and no server timeout applies.
 */

import type { AixParts_InlineImagePart } from '~/modules/aix/server/api/aix.wiretypes';
import { findModelVendor, type ModelVendorId } from '~/modules/llms/vendors/vendors.registry';
import { findServiceAccessOrThrow } from '~/modules/llms/vendors/vendor.helpers';

import { apiStream } from '~/common/util/trpc.client';

// IMPORTANT: Import TYPE (!)
import type { T2iCreateImageOutput, T2IWire_ImageGenerate_Input } from './protocol/imageGenerate.wiretypes';
import type { DT2IEngineAny, T2iGenerateOptions, T2IImageTask } from './t2i.types';
import { GEMINI_NB3_MODEL_REF, geminiImageModelLabel, geminiImageResolve } from './vendors/gemini/gemini.models';
import { GPT_IMAGE_AUTO, gptImageClampQuality, gptImageResolveModel } from './vendors/gptimage/gptimage.models';
import { imagineArtImageModelLabel, imagineArtImageResolveModel, imagineArtResolveAspectRatio } from './vendors/imagineart/imagineart.models';
import { LOCALAI_IMAGE_AUTO } from './vendors/localai/localai.models';
import { openRouterImageResolveModel } from './vendors/openrouter/openrouter.models';
import { t2iFindVendor } from './vendors/vendors.registry';


/** A vendor request before its access and context are added. */
type _RequestBody = T2IWire_ImageGenerate_Input extends infer TRequest ? TRequest extends unknown ? Omit<TRequest, 'access' | 't2iContextName'> : never : never;


/**
 * What the engine sends for a prompt: its settings resolved into vendor requests, every Auto filled in.
 * Setups that resolve to the same requests make the same images - e.g. Auto, and a pick of the model Auto uses.
 */
export function t2iImageGenerateRequests(
  engine: DT2IEngineAny,
  prompt: string,
  aixInlineImageParts: AixParts_InlineImagePart[],
  count: number,
  agiProfilePic?: true,
): {
  vendorName: string, // for error messages
  requests: _RequestBody[],
  generatorName?: string, // the painter name, where the model id the vendor returns is not it
} {
  switch (engine.vendorType) {

    case 't2i-azure':
    case 't2i-openai': {

      // the picks over the Auto values
      let { size, quality, outputFormat } = { ...GPT_IMAGE_AUTO, ...engine.profile };
      const { background, outputCompression, moderation } = { ...GPT_IMAGE_AUTO, ...engine.profile };
      let model = gptImageResolveModel(engine.profile.model, engine.vendorType);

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
      return {
        vendorName: 'OpenAI',
        requests: _batches<_RequestBody>(count, 10, imageCount => ({
          api: 'openai',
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
        })),
      };
    }

    case 't2i-localai': {
      if (aixInlineImageParts?.length)
        throw new Error('Image editing is only supported for GPT Image models');

      const { model, size } = { ...LOCALAI_IMAGE_AUTO, ...engine.profile };
      return {
        vendorName: 'LocalAI',
        requests: _batches<_RequestBody>(count, 10, imageCount => ({
          api: 'localai',
          generationConfig: { model: model.trim() || LOCALAI_IMAGE_AUTO.model, prompt, count: imageCount, size },
        })),
      };
    }

    case 't2i-openrouter': {
      if (aixInlineImageParts?.length)
        throw new Error('Image transformation is not yet available with OpenRouter. Please use an OpenAI or Gemini service instead.');

      // most OpenRouter image models cap n at 1 (all Gemini/FLUX/MAI/Riverflow models): one image per request
      const model = openRouterImageResolveModel(engine.profile.model);
      return {
        vendorName: 'OpenRouter',
        requests: _batches<_RequestBody>(count, 1, () => ({
          api: 'openrouter',
          generationConfig: { model, prompt, count: 1 },
        })),
      };
    }

    case 't2i-googleai': {

      // resolve the model and the profile options it accepts; Gemini lists its image models from the linked service, when there is one
      const serviceId = engine.credentials.type === 'llms-service' ? engine.credentials.serviceId : null;
      const { model, aspectRatio, imageSize, background } = geminiImageResolve(serviceId, engine.profile);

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
          ...(background && { background }),
        }),
      };

      // one image per request
      return {
        vendorName: 'Gemini',
        requests: _batches<_RequestBody>(count, 1, () => ({
          api: 'gemini',
          generationConfig,
          ...(aixInlineImageParts?.length && { editConfig: { inputImages: aixInlineImageParts } }),
        })),
        generatorName: model.label, // painter = model label (see t2iIsPainterName)
      };
    }

    case 't2i-imagineart': {
      if (aixInlineImageParts?.length)
        throw new Error('Image transformation is not yet available with ImagineArt. Please use an OpenAI or Gemini service instead.');

      // one image per generation: fan out, as with OpenRouter
      const model = imagineArtImageResolveModel(engine.profile.model);
      const aspectRatio = imagineArtResolveAspectRatio(model, engine.profile.aspectRatio);
      return {
        vendorName: 'ImagineArt',
        requests: _batches<_RequestBody>(count, 1, () => ({
          api: 'imagineart',
          generationConfig: {
            model,
            prompt: prompt.slice(0, 2000), // the catalog caps prompts at 2000 characters
            ...(agiProfilePic ? { aspectRatio: '1:1' as const } : aspectRatio && { aspectRatio }),
          },
        })),
        generatorName: imagineArtImageModelLabel(model), // painter = model label (see t2iIsPainterName)
      };
    }

    default:
      const _exhaustiveCheck: never = engine;
      throw new Error('Unknown T2I engine');
  }
}


export async function t2iImageGenerateForEngine(
  engine: DT2IEngineAny,
  prompt: string,
  aixInlineImageParts: AixParts_InlineImagePart[],
  count: number,
  { t2iContextName, agiProfilePic, abortSignal }: T2iGenerateOptions,
): Promise<T2iCreateImageOutput[]> {
  const { vendorName, requests, generatorName } = t2iImageGenerateRequests(engine, prompt, aixInlineImageParts, count, agiProfilePic);

  // the vendor fixes both the request shape and the access shape, so the pair is right by construction
  const access = _engineAccessOrThrow(engine);
  const images = await _runRequestsOrThrow(vendorName, requests.map(request => ({ ...request, access, t2iContextName }) as T2IWire_ImageGenerate_Input), abortSignal);

  return generatorName ? images.map(image => ({ ...image, generatorName })) : images;
}

/**
 * An image task of the engine (IT2IVendor.imageTasks): one image in, one out. Not a generation: no prompt, no count,
 * none of the engine's settings.
 */
export async function t2iImageTaskForEngine(engine: DT2IEngineAny, imageTask: T2IImageTask, image: AixParts_InlineImagePart, abortSignal: AbortSignal | undefined): Promise<T2iCreateImageOutput> {
  if (engine.vendorType !== 't2i-googleai')
    throw new Error(`${engine.label} does not run image tasks`);

  // Gemini: Nano Banana 3 takes the task, whatever model the engine is set to
  const [output] = await _runRequest({
    api: 'gemini',
    access: _engineAccessOrThrow(engine),
    t2iContextName: 'image-task',
    generationConfig: { model: GEMINI_NB3_MODEL_REF, prompt: '', task: imageTask.task, imageSize: imageTask.imageSize },
    editConfig: { inputImages: [image] },
  } as T2IWire_ImageGenerate_Input, abortSignal);
  if (!output)
    throw new Error('No image returned');
  return { ...output, generatorName: geminiImageModelLabel(GEMINI_NB3_MODEL_REF) };
}

/** Whether the engine's requests go browser-direct, and not through the server route. */
export function t2iEngineIsDirect(engine: DT2IEngineAny): boolean {
  try {
    return !!_engineAccessOrThrow(engine).clientSideFetch;
  } catch {
    return false; // no credentials: not usable either way
  }
}


// -- private --

/**
 * The engine's access: a linked AI service's own, or the one an AI service of the same vendor would have with the
 * engine's key - built by that vendor's getTransportAccess, so host rules and the direct flag live in one place.
 */
function _engineAccessOrThrow(engine: DT2IEngineAny): T2IWire_ImageGenerate_Input['access'] {
  const { credentials } = engine;
  if (credentials.type === 'llms-service')
    return findServiceAccessOrThrow<{}, T2IWire_ImageGenerate_Input['access']>(credentials.serviceId).transportAccess;

  const vendor = t2iFindVendor(engine.vendorType);
  if (!vendor?.ownKey)
    throw new Error(`No credentials for ${engine.label}`);
  // an image-only vendor has no AI service: its key builds the access directly
  if (vendor.ownKey.toAccess)
    return vendor.ownKey.toAccess(credentials) as T2IWire_ImageGenerate_Input['access'];
  const llmVendor = findModelVendor<object, T2IWire_ImageGenerate_Input['access']>(vendor.llmVendorId as ModelVendorId);
  if (!llmVendor || !vendor.ownKey.toServiceSetup)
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
function _batches<T>(count: number, maxPerRequest: number, makeRequest: (imageCount: number) => T): T[] {
  return Array.from({ length: Math.ceil(count / maxPerRequest) }, (_, i) => makeRequest(Math.min(maxPerRequest, count - i * maxPerRequest)));
}
