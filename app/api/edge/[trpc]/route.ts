import * as z from 'zod/v4';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';

import { appRouterEdge } from '~/server/trpc/trpc.router-edge';
import { createTRPCFetchContext } from '~/server/trpc/trpc.server';

const handlerEdgeRoutes = (req: Request) => fetchRequestHandler({
  endpoint: '/api/edge',
  router: appRouterEdge,
  // one call per HTTP request. Our streaming client marks its single call as a batch of one (trpc.client.ts, maxItems: 1):
  // `allowBatching: false` would refuse every chat
  maxBatchSize: 1,
  req,
  createContext: createTRPCFetchContext,
  onError: function({ path, error, type }) {

    // -> Error logging: all on DEV, server faults only on PROD
    if (process.env.NODE_ENV === 'development' || error.code === 'INTERNAL_SERVER_ERROR') {
      const errorString = error?.cause instanceof z.ZodError ? z.prettifyError(error.cause) : error.message;
      console.error(`\n❌ tRPC-edge "${path ?? 'unk-path'}" ${type} onError:\n${errorString}`);
    }

  },
});

// NOTE: Vercel's Edge runtime has fixed limits, which neither maxDuration nor the project's duration setting changes:
//       the response must start within 25s, then can stream for up to 300s
export const runtime = 'edge';
export { handlerEdgeRoutes as GET, handlerEdgeRoutes as POST };