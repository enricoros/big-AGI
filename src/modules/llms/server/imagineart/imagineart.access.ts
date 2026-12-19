/**
 * Isomorphic ImagineArt API access - works on both server and client.
 *
 * ImagineArt is an image-only vendor here: it has no chat models, so there is no AI service for it in
 * the models setup. Its image engine carries its own key, and this access is built from that key.
 * Generation is asynchronous: submit, then poll (see t2i/protocol/imageGenerate-imagineart).
 */

import * as z from 'zod/v4';
import { TRPCError } from '@trpc/server';

import { llmsApiUrl, llmsFixupHost } from '../../shared/llm.isomorphic';


// configuration
const DEFAULT_IMAGINEART_HOST = 'https://api.imagine.art';

export const IMAGINEART_API_PATHS = {
  imageGenerate: '/v1/image/generate',
  generationStatus: (generationId: string) => `/v1/generations/${encodeURIComponent(generationId)}/status`,
} as const;


// --- ImagineArt Access ---

export type ImagineArtAccessSchema = z.infer<typeof imagineArtAccessSchema>;
export const imagineArtAccessSchema = z.object({
  dialect: z.enum(['imagineart']),
  clientSideFetch: z.boolean().optional(), // always false in practice: requests go through the server route
  imagineArtKey: z.string().trim(),
  imagineArtHost: z.string().trim(),
});

export function imagineArtAccess(access: ImagineArtAccessSchema, apiPath: string): { headers: HeadersInit, url: string } {
  const key = access.imagineArtKey || '';
  if (!key)
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing ImagineArt API Key. Add it in the image generation settings.' });

  const host = llmsFixupHost(access.imagineArtHost || DEFAULT_IMAGINEART_HOST, apiPath);
  return {
    headers: {
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    url: llmsApiUrl(host, apiPath),
  };
}
