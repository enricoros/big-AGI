import { Release } from '~/common/app.release';


// moved to abortUtils.ts - transition alias, remove once no importer uses this path (some Beam files, and dev-only files)
export { abortWithReason, isAbortErrorLike } from './abortUtils';

/**
 * React can throw these when browser extensions or translation tools mutate
 * the DOM tree behind React's back. They are not actionable app crashes.
 */
export function isBenignDomMutationError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const message = error.message || '';
  if (error.name !== 'NotFoundError') return false;

  // WebKit throws these with its generic NotFoundError text, which names no call; the DOM call is the innermost stack frame
  if (message === 'The object can not be found here.')
    return /^(?:removeChild|insertBefore)@\[native code\]/.test(error.stack || '');

  return message.includes('removeChild')
    || message.includes('insertBefore')
    || message.includes('The node before which the new node is to be inserted is not a child of this node');
}

/**
 * Detect lazy bundle loading failures: the chunk request failed or timed out (network),
 * or a deployment removed the chunk files a browser tab still running the old app asks for.
 * A module that loaded and then threw while evaluating is not one of these.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const name = error.name || '';
  const message = error.message || '';

  return name === 'ChunkLoadError'
    || name === 'CSS_CHUNK_LOAD_FAILED'
    || message.includes('ChunkLoadError')
    || (message.includes('Loading chunk') && message.includes('failed'))
    || (message.includes('Loading CSS chunk') && message.includes('failed'));
}

/**
 * A dynamic import that survives a network blip: a chunk that did not arrive is asked for again after 1 s, then after
 * 3 s more, and the last failure stands. Not retried: a module that threw, and a request that was slow to fail (the
 * bundler's 120 s timeout), where the caller's fallback is already overdue.
 */
export async function importRetry<T>(load: () => Promise<T>): Promise<T> {
  for (const waitMs of [1000, 3000]) {
    const startedAt = Date.now();
    try {
      return await load();
    } catch (error) {
      if (!isChunkLoadError(error) || Date.now() - startedAt > 10_000) throw error;
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }
  }
  return load();
}


/**
 * Present an error to the user in a human-readable format.
 * Be exhaustive and not repetitive. Ignore the stack trace.
 */
export function presentErrorToHumans(error: any, mdBold: boolean = false, devWarnError: boolean = false): string {
  if (devWarnError)
    console.error('presentErrorToHumans', { errorType: typeof error, isError: error instanceof Error, error: error });

  // Handle Error objects
  if (error instanceof Error) {
    let message = error.name ? `[${error.name}] ` : '';
    message += error.message;
    if (mdBold)
      message = `**${message}**`;

    if (error.cause) {
      // shallow print of the message only
      if (error.cause instanceof Error)
        message += ` · cause: ${error.cause.message}.`;
      // to print it fully (not recommended), use the following:
      // message += ` · cause: ${presentErrorToHumans(error.cause)}`;
    }

    return message;
  }

  // Handle DOMException
  if (error instanceof DOMException)
    return `[DOMException] ${error.name}: ${error.message}`;

  // Handle string errors
  if (typeof error === 'string')
    return error;

  // Handle objects
  if (typeof error === 'object' && error !== null)
    return safeObjectToString(error);

  // Handle other types
  return `Unknown Error: ${String(error)} (type: ${typeof error})`;
}

function safeObjectToString(obj: object): string {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    let valueStr: string;
    if (typeof value === 'object' && value !== null) {
      valueStr = '[Object]';
    } else if (typeof value === 'function') {
      valueStr = '[Function]';
    } else {
      valueStr = String(value);
    }
    pairs.push(`${key}: ${valueStr}`);
  }
  return `{ ${pairs.join(', ')} }`;
}


/**
 * Serialize an error object to a plain object for storage or transmission.
 * Guards against circular references and pathological depth (cyclic `cause` chains,
 * self-referencing payloads, React fibers/DOM nodes) which would otherwise throw
 * 'Maximum call stack size exceeded' as this runs on every logged error payload.
 */
const SERIALIZE_ERROR_MAX_DEPTH = 24;

export function serializeError(value: any): any {
  return _serializeError(value, new WeakSet(), 0);
}

function _serializeError(value: any, seen: WeakSet<object>, depth: number): any {
  // cycle / depth guards (only objects can recurse)
  if (value !== null && typeof value === 'object') {
    if (seen.has(value)) return '[Circular]';
    if (depth > SERIALIZE_ERROR_MAX_DEPTH) return '[MaxDepth]';
    seen.add(value);
  }

  // handle Error objects
  if (value instanceof Error) {
    return {
      _isError: true,  // Mark as serialized error for identification
      name: value.name ?? 'SError',
      message: value.message ?? 'No SMessage',
      ...(value.stack !== undefined && { stack: value.stack }), // Include stack if available
      ...(value.cause !== undefined && { cause: _serializeError(value.cause, seen, depth + 1) }), // Recursively serialize cause
      // Capture other properties
      ...Object.fromEntries(
        Object.entries(value).filter(([k]) => !['name', 'message', 'stack', 'cause'].includes(k)),
      ),
    };
  }

  // handle objects that might contain errors
  if (value && typeof value === 'object') {
    if (Array.isArray(value)) {
      return value.map((v) => _serializeError(v, seen, depth + 1));
    }

    const result: Record<string, any> = {};
    for (const [key, val] of Object.entries(value)) {
      result[key] = _serializeError(val, seen, depth + 1);
    }
    return result;
  }

  // Return primitives as-is
  return value;
}

/**
 * Conditionally triggers the debugger
 */
export function maybeDebuggerBreak(): void {

  const isBreakEnabled = process.env.NEXT_PUBLIC_DEBUG_BREAKS === 'true';

  if (Release.IsNodeDevBuild && isBreakEnabled) {
    debugger; // This line will be hit only if DevTools are open.
    // Build tools often remove debugger statements in production.
  }
}
