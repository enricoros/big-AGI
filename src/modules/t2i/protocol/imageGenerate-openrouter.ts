import { TRPCError } from '@trpc/server';

import { fetchJsonOrTRPCThrow } from '~/server/trpc/trpc.router.fetchers';

import { heartbeatsWhileAwaiting } from '~/modules/aix/server/dispatch/heartbeatsWhileAwaiting';
import { openAIAccess, OPENROUTER_API_PATHS } from '~/modules/llms/server/openai/openai.access';
import { WireOpenRouterCreateImagesRequest, wireOpenRouterCreateImagesResponseSchema } from '~/modules/llms/server/openai/wiretypes/openrouter.wiretypes';

import { convert_Base64_To_UInt8Array, getImageInformationFromBytes } from '~/common/util/blobUtils';

import type { T2ICreateImageAsyncStreamOp, T2IWire_ImageGenerate_OpenRouter } from './imageGenerate.wiretypes';


/**
 * OpenRouter images API - a dedicated endpoint, with a different path and wire format than OpenAI's.
 */
export async function* imageGenerateOpenRouter(input: T2IWire_ImageGenerate_OpenRouter, signal: AbortSignal | undefined): AsyncGenerator<T2ICreateImageAsyncStreamOp> {
  const { access, generationConfig: config } = input;

  // -> state.started
  yield { p: 'state', state: 'started' };

  // -> heartbeats, while waiting for the generation response
  const wireResponse = yield* heartbeatsWhileAwaiting(
    fetchJsonOrTRPCThrow<object, WireOpenRouterCreateImagesRequest>({
      ...openAIAccess(access, config.model, OPENROUTER_API_PATHS.images),
      method: 'POST',
      body: {
        model: config.model,
        prompt: config.prompt,
        ...(config.count > 1 && { n: config.count }), // note: the current client fans out count=1 requests instead, as most models cap n at 1
        // least-strict content filters: BFL safety_tolerance 0-5 (default 2; >5 needs BFL authorization), OpenAI as the direct GPT Image default
        ...(config.model.startsWith('black-forest-labs/') && { provider: { options: { 'black-forest-labs': { safety_tolerance: 5 } } } }),
        ...(config.model.startsWith('openai/') && { provider: { options: { 'openai': { moderation: 'low' } } } }),
      },
      name: 'OpenAI/Openrouter',
      signal,
    })
      .catch((error: any) => {
        // if aborted, ignore the error, or else we'll throw an error
        if (signal?.aborted)
          return null; // de-facto ignores the error, and the connection is already gone

        // otherwise, re-throw the error
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Error: ${error?.message || error?.toString() || 'Unknown error'}`,
          cause: error,
        });
      }),
  );

  // null: there was an error
  if (!wireResponse)
    return null;

  // parse the response and emit all images in the response
  const { data: images, usage } = wireOpenRouterCreateImagesResponseSchema.parse(wireResponse);
  for (const image of images) {

    // b64_json is raw base64 and media_type may be absent - sniff the mime type and dimensions from the bytes
    let mimeType = image.media_type || 'image/png';
    let width = 0;
    let height = 0;
    try {
      ({ mimeType, width, height } = getImageInformationFromBytes(convert_Base64_To_UInt8Array(image.b64_json, 't2i.images.openrouter').buffer));
    } catch (error) {
      // unsupported format (e.g. WebP) - keep the media_type (or default) and unknown dimensions
      console.warn(`t2i.images.openrouter: could not sniff image (${mimeType})`, error);
    }

    // -> createImage
    yield {
      p: 'createImage',
      image: {
        mimeType,
        base64Data: image.b64_json,
        altText: image.revised_prompt || config.prompt,
        width,
        height,
        ...(usage?.prompt_tokens !== undefined ? { inputTokens: usage.prompt_tokens } : {}),
        ...(usage?.completion_tokens !== undefined ? { outputTokens: usage.completion_tokens } : {}),
        generatorName: config.model,
        parameters: { model: config.model },
        generatedAt: new Date().toISOString(),
      },
    };
  }
}
