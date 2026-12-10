/**
 * Work that a request starts and does not await, such as an analytics send. A serverless platform may stop the function
 * once its response is sent, and the work is dropped; a long-lived server finishes it, as the process outlives the request.
 *
 * optionallyWaitUntil() asks the platform to outlive a promise where the platform has such a call, and does nothing
 * elsewhere. The platform is found at call time through the request context it publishes, with no platform package:
 * - Vercel: the context that `waitUntil` of @vercel/functions reads
 * - Next.js's contract for a platform that supports `after()` (nextjs.org/docs/app/api-reference/functions/after),
 *   which Vercel's Next.js builder fills on both runtimes, on Edge from the function's own `waitUntil`
 */

type PlatformRequestContext = {
  get?: () => { waitUntil?: (promise: Promise<unknown>) => void } | undefined;
};

const _platformRequestContextKeys = [
  Symbol.for('@vercel/request-context'),
  Symbol.for('@next/request-context'),
];


/**
 * Returns `promise` as given, so the call wraps an expression in place. Call it in the request's own flow: the
 * platform's context is per request. Never throws, and the platform is handed a promise that cannot reject.
 */
export function optionallyWaitUntil<T>(promise: Promise<T>): Promise<T> {
  try {
    for (const key of _platformRequestContextKeys) {
      const context = (globalThis as { [key: symbol]: PlatformRequestContext | undefined })[key]?.get?.();
      if (typeof context?.waitUntil !== 'function') continue;
      context.waitUntil(promise.then(_settled, _settled));
      break;
    }
  } catch {
    // a platform that misbehaves does not reach the caller
  }
  return promise;
}

function _settled(): void {
  // the outcome stays with the caller's promise
}
