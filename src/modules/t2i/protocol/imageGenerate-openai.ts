import { TRPCError } from '@trpc/server';

import { fetchJsonOrTRPCThrow } from '~/server/trpc/trpc.router.fetchers';
import { serverCapitalizeFirstLetter } from '~/server/wire';

import { OpenAIWire_API_Images_Generations } from '~/modules/aix/server/dispatch/wiretypes/openai.wiretypes';
import { heartbeatsWhileAwaiting } from '~/modules/aix/server/dispatch/heartbeatsWhileAwaiting';
import { OPENAI_API_PATHS, openAIAccess, type OpenAIAccessSchema } from '~/modules/llms/server/openai/openai.access';

import { convert_Base64_To_UInt8Array } from '~/common/util/blobUtils';

import type { T2ICreateImageAsyncStreamOp, T2IWire_ImageGenerate_LocalAI, T2IWire_ImageGenerate_OpenAI } from './imageGenerate.wiretypes';


/**
 * OpenAI images API, GPT Image family (OpenAI, Azure): generations, or edits when reference images come along.
 */
export async function* imageGenerateOpenAI(input: T2IWire_ImageGenerate_OpenAI, signal: AbortSignal | undefined): AsyncGenerator<T2ICreateImageAsyncStreamOp> {
  const { access, generationConfig: config, editConfig } = input;
  const isEdit = !!editConfig?.inputImages?.length;

  // Prepare request body (JSON for generation, FormData for edit)
  let requestBody: OpenAIWire_API_Images_Generations.Request | FormData;
  let genImageMimeType = 'image/png'; // assume as default

  if (!isEdit) {

    const { count, ...restConfig } = config;
    requestBody = {
      ...restConfig,
      n: count,
      user: config.user || 'Big-AGI',
    };

    // auto-selects the output image mime type - or defaults to the first one
    if (requestBody.output_format === 'jpeg')
      genImageMimeType = 'image/jpeg';
    else if (requestBody.output_format === 'webp')
      genImageMimeType = 'image/webp';

  } else {
    requestBody = new FormData();

    // append required & optional fields
    const { prompt, model, count, quality, size, user } = config;
    requestBody.append('prompt', prompt);
    requestBody.append('model', model);
    if (count > 1) requestBody.append('n', '' + count);
    if (quality) requestBody.append('quality', quality);
    requestBody.append('size', size);
    requestBody.append('user', user || 'Big-AGI');

    // append input images
    const imagesCount = editConfig.inputImages.length;
    for (let i = 0; i < imagesCount; i++) {
      const { base64, mimeType } = editConfig.inputImages[i];
      requestBody.append(
        imagesCount === 1 ? 'image' : 'image[]',
        _base64ToBlob(base64, mimeType),
        `image_${i}.${mimeType.split('/')[1] || 'png'}`, // important to be a unique filename
      );
    }

    // append mask image if provided
    if (editConfig.maskImage)
      requestBody.append(
        'mask',
        _base64ToBlob(editConfig.maskImage.base64, editConfig.maskImage.mimeType),
        `mask.${editConfig.maskImage.mimeType.split('/')[1] || 'png'}`,
      );
  }

  yield* _postImagesAndEmit(access, config, requestBody, isEdit ? OPENAI_API_PATHS.imageEdits : OPENAI_API_PATHS.images, genImageMimeType, signal);
}


/**
 * LocalAI: the OpenAI images endpoint, serving stable diffusion models; generations only.
 */
export async function* imageGenerateLocalAI(input: T2IWire_ImageGenerate_LocalAI, signal: AbortSignal | undefined): AsyncGenerator<T2ICreateImageAsyncStreamOp> {
  const { access, generationConfig: config } = input;
  const { count, ...restConfig } = config;
  const requestBody = {
    ...restConfig,
    n: count,
    response_format: 'b64_json', // LocalAI defaults to a URL
    user: 'Big-AGI',
  };
  yield* _postImagesAndEmit(access, config, requestBody, OPENAI_API_PATHS.images, 'image/png', signal);
}


async function* _postImagesAndEmit(
  access: OpenAIAccessSchema,
  config: { model: string, prompt: string, size: string, count: number },
  requestBody: object | FormData,
  apiPath: string,
  genImageMimeType: string,
  signal: AbortSignal | undefined,
): AsyncGenerator<T2ICreateImageAsyncStreamOp> {

  // -> state.started
  yield { p: 'state', state: 'started' };

  // -> heartbeats, while waiting for the generation response
  const wireOpenAICreateImageOutput = yield* heartbeatsWhileAwaiting(
    fetchJsonOrTRPCThrow<OpenAIWire_API_Images_Generations.Response, object | FormData>({
      ...openAIAccess(access, config.model, apiPath),
      method: 'POST',
      body: requestBody,
      name: `OpenAI/${serverCapitalizeFirstLetter(access.dialect)}`,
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
  if (!wireOpenAICreateImageOutput)
    return null;

  // common image fields
  const [width, height] = config.size.split('x').map(nStr => parseInt(nStr));
  if (!width || !height) {
    console.error(`t2i.images.openai: invalid size ${config.size}`);
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: `[OpenAI Issue] Invalid size ${config.size}` });
  }
  const { count: _ignoreCount, prompt: origPrompt, ...parameters } = config;

  // parse the response and emit all images in the response
  const { data: images, usage: tokens } = OpenAIWire_API_Images_Generations.Response_schema.parse(wireOpenAICreateImageOutput);
  for (const image of images) {
    if (!('b64_json' in image)) {
      console.error(`t2i.images.openai: expected b64_json`, { image });
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: `[OpenAI Issue] Expected a b64_json, got a url` });
    }

    // -> createImage
    yield {
      p: 'createImage',
      image: {
        mimeType: genImageMimeType,
        base64Data: image.b64_json!,
        altText: image.revised_prompt || origPrompt,
        width,
        height,
        ...(tokens?.input_tokens !== undefined ? { inputTokens: tokens.input_tokens } : {}),
        ...(tokens?.output_tokens !== undefined ? { outputTokens: tokens.output_tokens } : {}),
        generatorName: config.model,
        parameters: parameters,
        generatedAt: new Date().toISOString(),
      },
    };
  }
}

/** Runtime-portable base64 -> Blob (browser, Node, Edge, workerd). */
function _base64ToBlob(base64Data: string, mimeType: string) {
  const bytes = convert_Base64_To_UInt8Array(base64Data, 't2i.images.base64ToBlob');
  return new Blob([bytes], { type: mimeType });
}
