import { TRPCError } from '@trpc/server';

import { fetchJsonOrTRPCThrow } from '~/server/trpc/trpc.router.fetchers';

import { GeminiWire_API_Generate_Content, GeminiWire_ContentParts } from '~/modules/aix/server/dispatch/wiretypes/gemini.wiretypes';
import { geminiAccess } from '~/modules/llms/server/gemini/gemini.access';
import { geminiSafetySettings } from '~/modules/aix/server/dispatch/chatGenerate/adapters/gemini.generateContent';
import { heartbeatsWhileAwaiting } from '~/modules/aix/server/dispatch/heartbeatsWhileAwaiting';

import type { T2ICreateImageAsyncStreamOp, T2IWire_ImageGenerate_Gemini } from './imageGenerate.wiretypes';
import { imageGenerateImageInfo } from './imageGenerate.imageInfo';


/**
 * One Nano Banana image per call: generateContent with the reference images (if any) before the prompt.
 * Thought images (drafts, emitted at thinking 'high') are skipped; the model's text becomes the alt text.
 *
 * With the upscale task (Nano Banana 3) the one reference image goes alone, as the API 400s on a text part, and comes
 * back at imageSize, with no text. Measured 2026-12-09: 2K in 13 s, 4K in 17 s (11 MB), 8K in 38 s (41 MB).
 */
export async function* imageGenerateGemini(input: T2IWire_ImageGenerate_Gemini, signal: AbortSignal | undefined): AsyncGenerator<T2ICreateImageAsyncStreamOp> {
  const { access, generationConfig: config, editConfig } = input;

  // -> state.started
  yield { p: 'state', state: 'started' };

  const { headers, url } = geminiAccess(access, config.model, GeminiWire_API_Generate_Content.postPath, false);
  const body: GeminiWire_API_Generate_Content.Request = {
    contents: [{
      role: 'user',
      parts: [
        ...(editConfig?.inputImages ?? []).map(image => GeminiWire_ContentParts.InlineDataPart(image.mimeType, image.base64)),
        ...(config.task ? [] : [GeminiWire_ContentParts.TextPart(config.prompt)]),
      ],
    }],
    safetySettings: geminiSafetySettings(access.minSafetyLevel),
    generationConfig: {
      responseModalities: config.task ? ['IMAGE'] : ['TEXT', 'IMAGE'],
      ...((config.aspectRatio || config.imageSize || config.background || config.task) && {
        imageConfig: {
          ...(config.aspectRatio && { aspectRatio: config.aspectRatio }),
          ...(config.imageSize && { imageSize: config.imageSize }),
          ...(config.background && { background: config.background === 'transparent' ? 'TRANSPARENT' as const : 'OPAQUE' as const }),
          ...(config.task && { task: 'UPSCALE' as const }),
        },
      }),
    },
    store: false, // opt out of request logging, as the chat adapter does
  };

  // -> heartbeats, while waiting for the generation response (4K takes 60-90s)
  const wireResponse = yield* heartbeatsWhileAwaiting(
    fetchJsonOrTRPCThrow<object, GeminiWire_API_Generate_Content.Request>({ url, method: 'POST', headers, body, signal, name: 'Gemini' })
      .catch((error: any) => {
        if (signal?.aborted)
          return null; // connection already gone
        throw error;
      }),
  );
  if (!wireResponse) return;

  const response = GeminiWire_API_Generate_Content.Response_schema.parse(wireResponse);
  const candidate = response.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];

  // the model's (non-thought) text, if any, describes the image
  const altText = parts.map(part => 'text' in part && !part.thought ? part.text.trim() : '').filter(Boolean).join('\n') || config.prompt;

  let imageCount = 0;
  for (const part of parts) {
    if (!('inlineData' in part) || part.thought || !part.inlineData.mimeType.startsWith('image/'))
      continue;

    const { mimeType, width, height } = imageGenerateImageInfo(part.inlineData.data, part.inlineData.mimeType, 't2i.images.gemini');

    // -> createImage
    imageCount++;
    yield {
      p: 'createImage',
      image: {
        mimeType,
        base64Data: part.inlineData.data,
        altText,
        width,
        height,
        ...(response.usageMetadata?.promptTokenCount !== undefined ? { inputTokens: response.usageMetadata.promptTokenCount } : {}),
        ...(response.usageMetadata?.candidatesTokenCount !== undefined ? { outputTokens: response.usageMetadata.candidatesTokenCount } : {}),
        generatorName: config.model,
        parameters: {
          model: config.model,
          ...(config.aspectRatio && { aspectRatio: config.aspectRatio }),
          ...(config.imageSize && { imageSize: config.imageSize }),
          ...(config.background && { background: config.background }),
          ...(config.task && { task: config.task }),
        },
        generatedAt: new Date().toISOString(),
      },
    };
  }

  // no image: surface why (e.g. IMAGE_SAFETY, IMAGE_RECITATION, a text-only refusal)
  if (!imageCount) {
    const reason = response.promptFeedback?.blockReason || candidate?.finishReason || 'no image returned';
    const message = candidate?.finishMessage || (altText !== config.prompt ? altText : '');
    throw new TRPCError({ code: 'BAD_REQUEST', message: `[Gemini] ${reason}${message ? `: ${message}` : ''}` });
  }
}
