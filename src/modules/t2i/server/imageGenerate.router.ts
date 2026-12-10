import { createTRPCRouter, edgeProcedure } from '~/server/trpc/trpc.server';

import { T2IWire, type T2ICreateImageAsyncStreamOp } from '../protocol/imageGenerate.wiretypes';
import { t2iImageGenerateCore } from '../protocol/imageGenerate.core';


export const t2iRouter = createTRPCRouter({

  /** Image generation, any vendor - streams heartbeats while the vendor works, then the images */
  imageGenerate: edgeProcedure
    .input(T2IWire.ImageGenerate_input_schema)
    .mutation(async function* ({ input, signal }): AsyncGenerator<T2ICreateImageAsyncStreamOp> {
      yield* t2iImageGenerateCore(input, signal);
    }),

});
