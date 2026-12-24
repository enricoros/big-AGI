import * as z from 'zod/v4';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';

import { appRouterCloud } from '~/server/trpc/trpc.router-cloud';
import { createTRPCFetchContext } from '~/server/trpc/trpc.server';
import { posthogServerSendException } from '~/server/posthog/posthog.server';

const handlerNodeRoutes = (req: Request) => fetchRequestHandler({
  endpoint: '/api/cloud',
  router: appRouterCloud,
  // one call per HTTP request. Our streaming client marks its single call as a batch of one (trpc.client.ts, maxItems: 1):
  // `allowBatching: false` would refuse every chat
  maxBatchSize: 1,
  req,
  createContext: createTRPCFetchContext,
  onError: async function({ path, error, type, ctx }) {

    // -> Error logging: all on DEV, server faults only on PROD
    if (process.env.NODE_ENV === 'development' || error.code === 'INTERNAL_SERVER_ERROR') {
      const errorString = error?.cause instanceof z.ZodError ? z.prettifyError(error.cause) : error.message;
      console.error(`\n❌ tRPC-cloud "${path ?? 'unk-path'}" ${type} onError:\n${errorString}`);
    }

    // -> Capture node errors
    await posthogServerSendException(error, undefined, {
      domain: 'trpc-onerror',
      runtime: 'nodejs',
      endpoint: path ?? 'unknown',
      method: req.method,
      url: req.url,
      additionalProperties: {
        error_code: error.code,
        error_type: type,
      },
    });
  },
});


// NOTE: the following statement breaks the build on non-pro deployments, and conditionals don't work either
//       so we resorted to raising the timeout from 10s to 60s in the vercel.json file instead
// export const maxDuration = 60;
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export { handlerNodeRoutes as GET, handlerNodeRoutes as POST };