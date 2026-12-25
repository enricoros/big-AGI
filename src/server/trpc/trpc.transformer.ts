/**
 * How values travel between our clients and our server: superjson, for what JSON lacks (`undefined`, dates, ...).
 * Import this rather than `superjson`.
 *
 * Clients read answers with it. The server reads input with its own reader, see trpc.transformer.server.ts: a type
 * registered here would reach the clients only.
 */
import superjson from 'superjson';


export const transformer = {
  serialize: superjson.serialize,
  deserialize: superjson.deserialize,
} as const;
