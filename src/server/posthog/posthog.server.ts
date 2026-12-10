/**
 * PostHog server-side capture: custom events and exceptions, each sent at once. The returned promise settles with the
 * send. For a caller that does not await it, the platform is asked to outlive the send (optionallyWaitUntil); where
 * the platform has no such call, the send relies on the request or the process outliving it.
 * Replaced with posthog.client-mock.ts on client builds via webpack.
 */
// [client-side] throw immediately if imported
if (typeof window !== 'undefined')
  throw new Error('[DEV] posthog.server: server module should never be imported on the client.');

import { PostHog } from 'posthog-node';

import { Release } from '~/common/app.release';
import { optionallyWaitUntil } from '~/server/waitUntil.server';


export const hasPostHogServer = !!process.env.NEXT_PUBLIC_POSTHOG_KEY;


// --- Client ---

declare global {
  // set by Vercel's Edge runtime, absent on Node
  // noinspection ES6ConvertVarToLetConst
  var EdgeRuntime: string | undefined;
}

let _posthogNodeClient: PostHog | null = null;

/**
 * The client of a send, with the lifetime the SDK's docs ask of each runtime (posthog.com/docs/libraries/node):
 * - Node: one client, kept for the life of the instance
 * - Edge: a new client, never kept across requests. On posthog-node 6 a kept one delivers for the first request of an
 *   instance and loses the later events in silence (seen on Vercel; the SDK's source says the same of a Workers
 *   isolate). Creating one takes microseconds and holds no timer
 */
function _posthogServerClient(): PostHog | null {
  if (!hasPostHogServer) return null;
  const perSend = typeof EdgeRuntime === 'string';
  if (!perSend && _posthogNodeClient) return _posthogNodeClient;
  const client = new PostHog(process.env.NEXT_PUBLIC_POSTHOG_KEY!, {
    host: 'https://us.i.posthog.com',
    // enableExceptionAutocapture: true, // untested, so disabled for now
    // nothing is queued: the sends below are the immediate ones
    flushAt: 1,
    flushInterval: 0,
  });
  // a send that fails is reported here and nowhere else: with no listener, some failures leave no trace
  client.on('error', error => console.warn('[PostHog] Not delivered:', error instanceof Error ? error.message : error));
  if (!perSend) _posthogNodeClient = client;
  return client;
}


// --- Server-Side Event and Exception Capture ---

/**
 * Send server-side custom events to PostHog
 * The posthog-node library automatically uses the right implementation for Edge vs Node.js
 */
export async function posthogServerSendEvent(eventName: string, distinctId: string, properties?: {
  runtime?: 'edge' | 'nodejs';
  $ip?: string; // PostHog property
  $pathname?: string; // PostHog property, URL path for the event
  //$useragent: PostHog user agent string, not needed - keep anonymous
  [key: string]: any;
}): Promise<void> {

  const client = _posthogServerClient();
  if (!client) return;

  try {

    const build = Release.buildInfo('backend');

    // immediate variant for serverless environments
    await optionallyWaitUntil(client.captureImmediate({
      distinctId,
      event: eventName,
      properties: {
        runtime: properties?.runtime || 'nodejs',
        ...properties,
        // Tenant and build context - added to all server events - matches client-side properties
        app_tenant: Release.TenantSlug,
        app_build_hash: build.gitSha || 'unknown',
        app_pkg_version: build.pkgVersion || 'unknown',
      },
    }));

  } catch (captureError) {
    // log the product analytics error
    console.warn('[PostHog] Error capturing event:', captureError);
  }
}


/**
 * Send server-side exceptions to PostHog
 * The posthog-node library automatically uses the right implementation for Edge vs Node.js
 */
export async function posthogServerSendException(error: Error | unknown, distinctId: string | undefined, context: {
  runtime: 'edge' | 'nodejs';
  domain: string; // e.g. 'trpc-onerror', which will become `server-trpc-onerror` in $exception_domain
  endpoint: string;
  method?: string;
  url?: string;
  additionalProperties?: Record<string, any>;
}): Promise<void> {

  const client = _posthogServerClient();
  if (!client) return;

  // origin and path only: tRPC GET requests carry their input in the query string, access objects with API keys included
  context = { ...context, url: context.url?.split('?')[0] };

  try {

    const build = Release.buildInfo('backend');

    // For server exceptions, use a consistent distinctId when no user is provided
    // This groups exceptions by runtime type for better error pattern analysis
    const effectiveDistinctId = distinctId || `server_${context.runtime}_errors`;

    // immediate variant for serverless environments
    await optionallyWaitUntil(client.captureExceptionImmediate(error, {
      distinctId: effectiveDistinctId,
      properties: {
        agi_domain: `server-${context.domain}`,
        agi_runtime: context.runtime,
        // Context properties
        endpoint: context.endpoint,
        method: context.method,
        url: context.url,
        // Tenant and build context (added to all server exceptions)
        app_tenant: Release.TenantSlug,
        app_build_hash: build.gitSha || 'unknown',
        app_pkg_version: build.pkgVersion || 'unknown',
        // Any additional properties
        ...context.additionalProperties,
      },
    }));

  } catch (captureError) {
    // log the error analytics error
    console.warn('[PostHog] Error capturing exception:', captureError);
  }
}


/** Nothing to flush: no send is queued, each goes out at once and its promise is the only handle on it. Kept for its importers. */
export async function posthogServerShutdown(): Promise<void> {
  // no-op
}
