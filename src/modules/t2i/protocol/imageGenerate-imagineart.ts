import * as z from 'zod/v4';
import { TRPCError } from '@trpc/server';

import { fetchJsonOrTRPCThrow, fetchResponseOrTRPCThrow, TRPCFetcherError } from '~/server/trpc/trpc.router.fetchers';

import { heartbeatsWhileAwaiting } from '~/modules/aix/server/dispatch/heartbeatsWhileAwaiting';
import { IMAGINEART_API_PATHS, imagineArtAccess } from '~/modules/llms/server/imagineart/imagineart.access';

import type { T2ICreateImageAsyncStreamOp, T2IWire_ImageGenerate_ImagineArt } from './imageGenerate.wiretypes';
import { imageGenerateImageInfo } from './imageGenerate.imageInfo';


// ImagineArt generation is asynchronous: POST /v1/image/generate answers 202 with a generation id,
// then GET /v1/generations/{id}/status is polled until it completes (data.images[].url, signed URLs)
// or fails. Docs: https://platform.imagine.art/docs

const _POLL_INTERVAL_MS = 3_000;
const _POLL_TIMEOUT_MS = 10 * 60_000;

const _generationSchema = z.object({
  status: z.string().optional(),
  data: z.object({
    id: z.string().optional(),
    generation_id: z.string().optional(),
    status: z.string().optional(),
    message: z.string().optional(),
    error: z.string().optional(),
    images: z.array(z.object({ url: z.string() })).optional(),
  }).optional(),
  id: z.string().optional(),
  generation_id: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
type _Generation = z.infer<typeof _generationSchema>;


/**
 * ImagineArt images API - submit one generation, poll it, download the result.
 */
export async function* imageGenerateImagineArt(input: T2IWire_ImageGenerate_ImagineArt, signal: AbortSignal | undefined): AsyncGenerator<T2ICreateImageAsyncStreamOp> {
  const { access, generationConfig: config } = input;

  // -> state.started
  yield { p: 'state', state: 'started' };

  // -> heartbeats, while submitting, polling and downloading
  const images = yield* heartbeatsWhileAwaiting(
    _generateAndDownload(access, config, signal)
      .catch((error: any) => {
        // if aborted, ignore the error, or else we'll throw an error
        if (signal?.aborted)
          return null; // de-facto ignores the error, and the connection is already gone

        // otherwise, re-throw the error
        throw error instanceof TRPCError ? error : new TRPCError({
          code: 'BAD_REQUEST',
          message: `Error: ${error?.message || error?.toString() || 'Unknown error'}`,
          cause: error,
        });
      }),
  );

  // null: there was an error
  if (!images)
    return null;

  for (const image of images) {
    const { mimeType, width, height } = imageGenerateImageInfo(image.base64Data, image.mimeType, 't2i.images.imagineart');

    // -> createImage
    yield {
      p: 'createImage',
      image: {
        mimeType,
        base64Data: image.base64Data,
        altText: config.prompt,
        width,
        height,
        generatorName: config.model,
        parameters: { model: config.model, ...(config.aspectRatio && { aspectRatio: config.aspectRatio }) },
        generatedAt: new Date().toISOString(),
      },
    };
  }
}


async function _generateAndDownload(
  access: T2IWire_ImageGenerate_ImagineArt['access'],
  config: T2IWire_ImageGenerate_ImagineArt['generationConfig'],
  signal: AbortSignal | undefined,
): Promise<{ mimeType: string, base64Data: string }[]> {

  // submit: only the inputs the model's catalog entry lists are accepted, anything else is a 400
  const submitted = _generationSchema.parse(await fetchJsonOrTRPCThrow({
    ...imagineArtAccess(access, IMAGINEART_API_PATHS.imageGenerate),
    method: 'POST',
    body: {
      model: config.model,
      input: {
        prompt: config.prompt,
        ...(config.aspectRatio && { aspect_ratio: config.aspectRatio }),
      },
    },
    name: 'ImagineArt',
    signal,
  }));

  const generationId = submitted.data?.id || submitted.data?.generation_id || submitted.id || submitted.generation_id;
  if (!generationId)
    throw new Error(_generationError(submitted, 'ImagineArt did not return a generation id'));

  // poll until the generation completes or fails
  const deadline = Date.now() + _POLL_TIMEOUT_MS;
  for (;;) {
    await _sleep(_POLL_INTERVAL_MS, signal);

    let generation: _Generation;
    try {
      generation = _generationSchema.parse(await fetchJsonOrTRPCThrow({
        ...imagineArtAccess(access, IMAGINEART_API_PATHS.generationStatus(generationId)),
        name: 'ImagineArt',
        signal,
      }));
    } catch (error) {
      // rate limited while polling: wait as asked and keep polling, the generation is still running
      if (error instanceof TRPCFetcherError && error.httpStatus === 429 && Date.now() < deadline) {
        await _sleep(error.httpRetryAfterMs ?? _POLL_INTERVAL_MS, signal);
        continue;
      }
      throw error;
    }

    const status = (generation.data?.status || generation.status || '').toLowerCase();
    if (status === 'completed') {
      const urls = (generation.data?.images ?? []).map(image => image.url).filter(Boolean);
      if (!urls.length)
        throw new Error('ImagineArt completed the generation without an image');
      return await Promise.all(urls.map(url => _downloadImage(url, signal)));
    }
    if (status === 'failed' || status === 'error' || status === 'cancelled' || status === 'canceled')
      throw new Error(_generationError(generation, `ImagineArt generation ${status}`));
    if (Date.now() >= deadline)
      throw new Error(`ImagineArt generation ${generationId} was still ${status || 'running'} after ${_POLL_TIMEOUT_MS / 60_000} minutes`);
    // pending / processing: keep polling
  }
}

function _generationError(generation: _Generation, fallback: string): string {
  return generation.data?.message || generation.data?.error || generation.message || generation.error || fallback;
}

/** The result URLs are signed and expire, so the image is downloaded and stored like every other vendor's. */
async function _downloadImage(url: string, signal: AbortSignal | undefined): Promise<{ mimeType: string, base64Data: string }> {
  const response = await fetchResponseOrTRPCThrow({ url, name: 'ImagineArt', signal });
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return {
    mimeType: response.headers.get('content-type')?.split(';')[0].trim() || 'image/png',
    base64Data: btoa(binary),
  };
}

function _sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted)
      return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
