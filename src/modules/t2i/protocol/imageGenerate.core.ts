/**
 * T2I image protocol core - one image request, dispatched to its vendor API.
 *
 * Runs unchanged on the server (server/imageGenerate.router) and in the browser (t2i.client.imageGenerate, direct
 * path), as does all of this folder: server-only code belongs in ../server.
 * Yields: state 'started', heartbeats while waiting, then one 'createImage' per image.
 */

import type { T2ICreateImageAsyncStreamOp, T2IWire_ImageGenerate_Input } from './imageGenerate.wiretypes';
import { imageGenerateGemini } from './imageGenerate-gemini';
import { imageGenerateLocalAI, imageGenerateOpenAI } from './imageGenerate-openai';
import { imageGenerateOpenRouter } from './imageGenerate-openrouter';
import { imageGenerateImagineArt } from './imageGenerate-imagineart';


export async function* t2iImageGenerateCore(input: T2IWire_ImageGenerate_Input, signal: AbortSignal | undefined): AsyncGenerator<T2ICreateImageAsyncStreamOp> {
  switch (input.api) {
    case 'openai':
      return yield* imageGenerateOpenAI(input, signal);
    case 'localai':
      return yield* imageGenerateLocalAI(input, signal);
    case 'openrouter':
      return yield* imageGenerateOpenRouter(input, signal);
    case 'gemini':
      return yield* imageGenerateGemini(input, signal);
    case 'imagineart':
      return yield* imageGenerateImagineArt(input, signal);
    default:
      const _exhaustiveCheck: never = input;
      throw new Error(`Unknown image API: ${(input as any)?.api}`);
  }
}
