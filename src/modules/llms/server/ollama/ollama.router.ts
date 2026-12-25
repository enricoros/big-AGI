import * as z from 'zod/v4';
import { TRPCError } from '@trpc/server';

import { createTRPCRouter, edgeProcedure } from '~/server/trpc/trpc.server';
import { fetchTextOrTRPCThrow, TRPCFetcherError } from '~/server/trpc/trpc.router.fetchers';
import { outboundIsPublicOnly } from '~/server/outbound';
import { serverCapitalizeFirstLetter } from '~/server/wire';

import { ListModelsResponse_schema } from '../llm.server.types';
import { listModelsRunDispatch } from '../listModels.dispatch';

import { OLLAMA_BASE_MODELS, OLLAMA_PREV_UPDATE } from './ollama.models';
import { ollamaAccess, ollamaAccessSchema } from './ollama.access';


// async function ollamaGET<TOut extends object>(access: OllamaAccessSchema, apiPath: string /*, signal?: AbortSignal*/): Promise<TOut> {
//   const { headers, url } = ollamaAccess(access, apiPath);
//   return await fetchJsonOrTRPCThrow<TOut>({ url, headers, name: 'Ollama' });
// }

// async function ollamaPOST<TOut extends object, TPostBody extends object>(access: OllamaAccessSchema, body: TPostBody, apiPath: string /*, signal?: AbortSignal*/): Promise<TOut> {
//   const { headers, url } = ollamaAccess(access, apiPath);
//   return await fetchJsonOrTRPCThrow<TOut, TPostBody>({ url, method: 'POST', headers, body, name: 'Ollama' });
// }


// Router Input/Output Schemas

const accessOnlySchema = z.object({
  access: ollamaAccessSchema,
});

const adminPullModelSchema = z.object({
  access: ollamaAccessSchema,
  name: z.string(),
});

// Admin calls: an address that is not Ollama's own (a proxy with a login page, a website) answers with pages of its own.
// The admin screen gets Ollama's two fields, or the HTTP status

const ADMIN_TEXT_MAX = 1000; // a failed download quotes its long signed URL first, and the cause after it
const ADMIN_TIMEOUT_MS = 20_000; // under the 25 seconds an Edge function has to start its answer
const ADMIN_PULL_TIMEOUT_LOCAL_MS = 60 * 60_000; // a large model, on a server of one's own (outboundIsPublicOnly doubles as 'a hosted server' here)

const adminAnswerSchema = z.object({
  status: z.string().transform(text => text.slice(0, ADMIN_TEXT_MAX)).optional(),
  error: z.string().transform(text => text.slice(0, ADMIN_TEXT_MAX)).optional(),
});

function parseAdminAnswer(text: string): z.infer<typeof adminAnswerSchema> | null {
  try {
    return adminAnswerSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

async function ollamaAdminCall(operation: 'pull' | 'delete', input: z.infer<typeof adminPullModelSchema>): Promise<string> {
  const { headers, url } = ollamaAccess(input.access, `/api/${operation}`);
  const timeoutMs = operation === 'pull' && !outboundIsPublicOnly() ? ADMIN_PULL_TIMEOUT_LOCAL_MS : ADMIN_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);
  const request = { url, headers, body: { 'name': input.name }, name: `Ollama::${operation}`, signal };
  try {
    return operation === 'pull' ? await fetchTextOrTRPCThrow({ ...request, method: 'POST' })
      : await fetchTextOrTRPCThrow({ ...request, method: 'DELETE' });
  } catch (error) {
    // plain errors on purpose: the message of a TRPCFetcherError quotes the page that answered
    if (signal.aborted)
      throw new TRPCError({ code: 'BAD_REQUEST', message: `Ollama ${operation} issue: timed out.` });
    if (error instanceof TRPCFetcherError && error.category === 'http')
      throw new TRPCError({ code: 'BAD_REQUEST', message: `Ollama ${operation} issue: HTTP ${error.httpStatus}${error.httpStatus === 404 ? ': no such model, or this is not an Ollama address' : ''}.` });
    throw error;
  }
}

// this may not be needed
const listPullableOutputSchema = z.object({
  pullableModels: z.array(z.object({
    id: z.string(),
    label: z.string(),
    tag: z.string(),
    tags: z.array(z.string()),
    description: z.string(),
    pulls: z.number(),
    isNew: z.boolean(),
  })),
});


export const llmOllamaRouter = createTRPCRouter({

  /* Ollama: List the Models available */
  listModels: edgeProcedure
    .input(accessOnlySchema)
    .output(ListModelsResponse_schema)
    .query(async ({ ctx, input, signal }) => {

      return await listModelsRunDispatch(input.access, signal);
    }),


  /* Ollama: models that can be pulled */
  adminListPullable: edgeProcedure
    .input(accessOnlySchema)
    .output(listPullableOutputSchema)
    .query(async (/*{ ctx, input } unused */) => {
      return {
        pullableModels: Object.entries(OLLAMA_BASE_MODELS).map(([model_id, model]) => ({
          id: model_id,
          label: serverCapitalizeFirstLetter(model_id),
          tag: 'latest',
          tags: model.tags?.length ? model.tags : [],
          description: '', // model.description, // REMOVED description - bloated and not used by nobody
          pulls: model.pulls,
          isNew: !!model.added && model.added > OLLAMA_PREV_UPDATE,
        })),
      };
    }),

  /* Ollama: pull a model */
  adminPull: edgeProcedure
    .input(adminPullModelSchema)
    .mutation(async ({ input }) => {

      // fetch as a large text buffer, made of JSONs separated by newlines
      const pullRequest = await ollamaAdminCall('pull', input);

      // accumulate status and error messages
      let lastStatus: string = 'unknown';
      let lastError: string | undefined = undefined;
      for (let string of pullRequest.trim().split('\n')) {
        const message = parseAdminAnswer(string);
        if (!message)
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Ollama pull issue: this host did not answer as Ollama does.' });
        if (message.status)
          lastStatus = input.name + ': ' + message.status;
        if (message.error)
          lastError = message.error;
      }

      return { status: lastStatus, error: lastError };
    }),

  /* Ollama: delete a model */
  adminDelete: edgeProcedure
    .input(adminPullModelSchema)
    .mutation(async ({ input }) => {
      const deleteOutput = await ollamaAdminCall('delete', input);
      if (deleteOutput?.length && deleteOutput !== 'null')
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Ollama delete issue: ' + (parseAdminAnswer(deleteOutput)?.error || 'this host did not answer as Ollama does.') });
    }),

});
