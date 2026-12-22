import * as z from 'zod/v4';

import { createTRPCRouter, edgeProcedure } from '~/server/trpc/trpc.server';
import { env } from '~/server/env.server';
import { fetchJsonOrTRPCThrow, fetchResponseOrTRPCThrow, fetchTextOrTRPCThrow } from '~/server/trpc/trpc.router.fetchers';

import { convert_UInt8Array_To_Base64 } from '~/common/util/blobUtils';

import { FileMetadataResponse_schema, ListModelsResponse_schema, UpstreamResourceId_schema } from '../llm.server.types';
import { listModelsRunDispatch } from '../listModels.dispatch';
import { llmsAssertFilesHost } from '../llm.server.files';
import { llmsIsNativeAnthropicHost, llmsIsServerHost } from '../../shared/llm.isomorphic';

import { ANTHROPIC_API_PATHS, anthropicAccess, AnthropicAccessSchema, anthropicAccessSchema } from './anthropic.access';


// Mappers

function anthropicFileAccess(access: AnthropicAccessSchema, filePath: string) {
  llmsAssertFilesHost('Anthropic', llmsIsNativeAnthropicHost(access.anthropicHost) || llmsIsServerHost(access.anthropicHost, env.ANTHROPIC_API_HOST || ''));
  return anthropicAccess(access, `${ANTHROPIC_API_PATHS.files}/${filePath}`, { enableSkills: true, enableCodeExecution: true });
}


// Input Schemas

const listModelsInputSchema = z.object({
  access: anthropicAccessSchema,
});


// Router

export const llmAnthropicRouter = createTRPCRouter({

  /* [Anthropic] list models - https://docs.anthropic.com/claude/docs/models-overview */
  listModels: edgeProcedure
    .input(listModelsInputSchema)
    .output(ListModelsResponse_schema)
    .query(async ({ input: { access }, signal }) => {

      return await listModelsRunDispatch(access, signal);
    }),

  /* [Anthropic] Files API - delete file permanently from Anthropic servers */
  fileApiDelete: edgeProcedure
    .input(z.object({
      access: anthropicAccessSchema,
      fileId: UpstreamResourceId_schema,
    }))
    .mutation(async ({ input: { access, fileId } }) => {
      const { headers, url } = anthropicFileAccess(access, fileId);
      await fetchTextOrTRPCThrow({ url, headers, method: 'DELETE', name: 'Anthropic' });
      return { success: true };
    }),

  /* [Anthropic] Files API - download file content */
  fileApiDownload: edgeProcedure
    .input(z.object({
      access: anthropicAccessSchema,
      fileId: UpstreamResourceId_schema,
    }))
    .query(async ({ input: { access, fileId } }) => {
      const { headers, url } = anthropicFileAccess(access, `${fileId}/content`);
      const response = await fetchResponseOrTRPCThrow({ url, headers, name: 'Anthropic' });

      // Guard against excessively large files (10 MB limit)
      const MAX_FILE_BYTES = 10 * 1024 * 1024;
      const contentLength = parseInt(response.headers.get('content-length') || '0', 10);
      if (contentLength > MAX_FILE_BYTES)
        throw new Error(`File too large to download (${(contentLength / 1024 / 1024).toFixed(1)} MB, limit ${MAX_FILE_BYTES / 1024 / 1024} MB)`);

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_FILE_BYTES)
        throw new Error(`File too large to download (${(arrayBuffer.byteLength / 1024 / 1024).toFixed(1)} MB, limit ${MAX_FILE_BYTES / 1024 / 1024} MB)`);

      return {
        base64Data: convert_UInt8Array_To_Base64(new Uint8Array(arrayBuffer), 'llms.anthropic.fileDownload'),
        mimeType: response.headers.get('content-type') || 'application/octet-stream',
      };
    }),

  /* [Anthropic] Files API - get file metadata */
  fileApiGetMetadata: edgeProcedure
    .input(z.object({
      access: anthropicAccessSchema,
      fileId: UpstreamResourceId_schema,
    }))
    .output(FileMetadataResponse_schema)
    .query(async ({ input: { access, fileId } }) => {
      const { headers, url } = anthropicFileAccess(access, fileId);
      return await fetchJsonOrTRPCThrow({ url, headers, name: 'Anthropic' });
    }),

});
