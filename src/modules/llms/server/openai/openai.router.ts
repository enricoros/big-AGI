import * as z from 'zod/v4';
import { TRPCError } from '@trpc/server';

import { OUTBOUND_REFUSED_CODE } from '~/server/outbound';
import { createTRPCRouter, edgeProcedure } from '~/server/trpc/trpc.server';
import { env } from '~/server/env.server';
import { fetchJsonOrTRPCThrow, fetchResponseOrTRPCThrow, fetchTextOrTRPCThrow, TRPCFetcherError } from '~/server/trpc/trpc.router.fetchers';
import { serverCapitalizeFirstLetter } from '~/server/wire';

import { convert_UInt8Array_To_Base64 } from '~/common/util/blobUtils';

import { wireLocalAIModelsApplyOutputSchema, wireLocalAIModelsAvailableOutputSchema, wireLocalAIModelsListOutputSchema } from './wiretypes/localai.wiretypes';

import { type ListModelsResponse, ListModelsResponse_schema, UpstreamResourceId_schema } from '../llm.server.types';
import { listModelsRunDispatch } from '../listModels.dispatch';
import { llmsAssertFilesHost } from '../llm.server.files';
import { llmsIsNativeOpenAIHost, llmsIsServerHost } from '../../shared/llm.isomorphic';

import { openAIAccess, openAIAccessSchema, OpenAIAccessSchema } from './openai.access';


// Router Input/Output Schemas

const listModelsInputSchema = z.object({
  access: openAIAccessSchema,
});


export const llmOpenAIRouter = createTRPCRouter({

  /* [OpenAI] List the Models available */
  listModels: edgeProcedure
    .input(listModelsInputSchema)
    .output(ListModelsResponse_schema)

    // tRPC middleware: log errors for this procedure - as we don't have proper try/catch blocks yet
    .use(async ({ next, path, signal, input }) => {
      const result = await next();

      // [PROD] log/warn listModel errors
      if (!result.ok && result.error) {

        // Network errors: do not log it here in production - likely a user error/net inaccessible
        const isConnRefused = result.error instanceof TRPCFetcherError && ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', OUTBOUND_REFUSED_CODE].includes(result.error.connErrorName || '');
        if (isConnRefused) return result;

        // Input validation errors (e.g. missing/invalid host): client-input problem, message-only line without a stack
        if (!(result.error instanceof TRPCFetcherError) && result.error.code === 'BAD_REQUEST') {
          console.log(`\n❌ ${path}(${input.access?.dialect || '?'}): ${result.error.message}`);
          return result;
        }

        // '401 unauthorized' is expected with wrong/missing API keys - log instead of warn
        const is401 = result.error instanceof TRPCFetcherError && result.error.httpStatus === 401;
        const isLocalAI = input.access?.dialect === 'localai';
        console[(is401 || isLocalAI) ? 'log' : 'warn'](`\n❌ ${path}(${input.access?.dialect || '?'}):${signal?.aborted ? ' [ABORTED]' : ''}`, result.error);
      }

      // [DEV] NOTE: the trpc onError will also log next when in development mode, @see handlerEdgeRoutes

      return result;
    })

    .query(async ({ input: { access }, signal }): Promise<ListModelsResponse> => {

      return await listModelsRunDispatch(access, signal);
    }),


  /* [OpenAI] Containers API - download a code-interpreter-generated container file (referenced by a container_file_citation annotation) */
  containerFileDownload: edgeProcedure
    .input(z.object({
      access: openAIAccessSchema,
      containerId: UpstreamResourceId_schema,
      fileId: UpstreamResourceId_schema,
    }))
    .query(async ({ input: { access, containerId, fileId } }) => {
      const { headers, url } = openaiContainerFileAccess(access, containerId, `${fileId}/content`);
      const response = await fetchResponseOrTRPCThrow({ url, headers, name: 'OpenAI' });

      // Guard against excessively large files (10 MB limit) - mirrors the Anthropic file download endpoint
      const MAX_FILE_BYTES = 10 * 1024 * 1024;
      const contentLength = parseInt(response.headers.get('content-length') || '0', 10);
      if (contentLength > MAX_FILE_BYTES)
        throw new Error(`File too large to download (${(contentLength / 1024 / 1024).toFixed(1)} MB, limit ${MAX_FILE_BYTES / 1024 / 1024} MB)`);

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_FILE_BYTES)
        throw new Error(`File too large to download (${(arrayBuffer.byteLength / 1024 / 1024).toFixed(1)} MB, limit ${MAX_FILE_BYTES / 1024 / 1024} MB)`);

      return {
        base64Data: convert_UInt8Array_To_Base64(new Uint8Array(arrayBuffer), 'llms.openai.fileDownload'),
        mimeType: response.headers.get('content-type') || 'application/octet-stream',
      };
    }),

  /* [OpenAI] Containers API - delete a container file (the container itself expires on its own) */
  containerFileDelete: edgeProcedure
    .input(z.object({
      access: openAIAccessSchema,
      containerId: UpstreamResourceId_schema,
      fileId: UpstreamResourceId_schema,
    }))
    .mutation(async ({ input: { access, containerId, fileId } }) => {
      const { headers, url } = openaiContainerFileAccess(access, containerId, fileId);
      try {
        await fetchTextOrTRPCThrow({ url, headers, method: 'DELETE', name: 'OpenAI' });
        return { success: true, alreadyGone: false };
      } catch (error: any) {
        // 404: the file is gone, or the whole container expired ("Container is expired.") - the outcome the caller wanted
        if (error instanceof TRPCFetcherError && error.httpStatus === 404)
          return { success: true, alreadyGone: true };
        throw error;
      }
    }),


  // --- Dialect-specific procedures ---

  /* [LocalAI] List all Model Galleries */
  dialectLocalAI_galleryModelsAvailable: edgeProcedure
    .input(listModelsInputSchema)
    .query(async ({ input: { access } }) => {
      const wireLocalAIModelsAvailable = await openaiGETOrThrow(access, '/models/available');
      try {
        return wireLocalAIModelsAvailableOutputSchema.parse(wireLocalAIModelsAvailable).filter(model => !!model.name);
      } catch (error: any) {
        throw new TRPCError({
          code: 'UNPROCESSABLE_CONTENT',
          message: `[LocalAI gallery issue]: The gallery response format is not compatible. ${error?.message || 'Schema validation failed.'}`,
        });
      }
    }),

  /* [LocalAI] Download a model from a Model Gallery */
  dialectLocalAI_galleryModelsApply: edgeProcedure
    .input(z.object({
      access: openAIAccessSchema,
      galleryName: z.string(),
      modelName: z.string(),
    }))
    .mutation(async ({ input: { access, galleryName, modelName } }) => {
      const galleryModelId = `${galleryName}@${modelName}`;
      const wireLocalAIModelApply = await openaiPOSTOrThrow(access, null, { id: galleryModelId }, '/models/apply');
      return wireLocalAIModelsApplyOutputSchema.parse(wireLocalAIModelApply);
    }),

  /* [LocalAI] Poll for a Model download Job status */
  dialectLocalAI_galleryModelsJob: edgeProcedure
    .input(z.object({
      access: openAIAccessSchema,
      jobId: z.guid(), // LocalAI job uuid
    }))
    .query(async ({ input: { access, jobId } }) => {
      const wireLocalAIModelsJobs = await openaiGETOrThrow(access, `/models/jobs/${encodeURIComponent(jobId)}`);
      return wireLocalAIModelsListOutputSchema.parse(wireLocalAIModelsJobs);
    }),

});


// Mappers - all access logic is now in openai.access.ts

function openaiContainerFileAccess(access: OpenAIAccessSchema, containerId: string, filePath: string) {
  llmsAssertFilesHost('OpenAI', access.dialect === 'openai' && (llmsIsNativeOpenAIHost(access.oaiHost) || llmsIsServerHost(access.oaiHost, env.OPENAI_API_HOST || '')));
  return openAIAccess(access, null, `/v1/containers/${containerId}/files/${filePath}`);
}

async function openaiGETOrThrow<TOut extends object>(access: OpenAIAccessSchema, apiPath: string, signal: undefined | AbortSignal = undefined): Promise<TOut> {
  const { headers, url } = openAIAccess(access, null, apiPath);
  return await fetchJsonOrTRPCThrow<TOut>({ url, headers, name: `OpenAI/${serverCapitalizeFirstLetter(access.dialect)}`, signal });
}

async function openaiPOSTOrThrow<TOut extends object, TPostBody extends object | FormData>(access: OpenAIAccessSchema, modelRefId: string | null, body: TPostBody, apiPath: string, signal: undefined | AbortSignal = undefined): Promise<TOut> {
  const { headers, url } = openAIAccess(access, modelRefId, apiPath);
  return await fetchJsonOrTRPCThrow<TOut, TPostBody>({ url, method: 'POST', headers, body, name: `OpenAI/${serverCapitalizeFirstLetter(access.dialect)}`, signal });
}

