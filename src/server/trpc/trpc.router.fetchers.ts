import { TRPCError } from '@trpc/server';

import { OUTBOUND_REFUSED_CODE, outboundFetch, OutboundRefusedError } from '~/server/outbound';
import { debugGenerateCurlCommand, safeErrorString, SERVER_DEBUG_WIRE } from '~/server/wire';

import { isBrowserNetworkError, isBrowserOffline } from '~/common/util/fetchFailures';


// configuration
const SERVER_LOG_FETCHERS_ERRORS = !process.env.SUPPRESS_FETCHER_LOGS; // default: true - log all fetcher errors to the console
const SERVER_DEBUG_FETCH_HEADERS = false; // log response headers (rate limits, etc.)
const UPSTREAM_TEXT_MAX = 480; // an upstream error body, as quoted: fits typical provider rate-limit/auth/quota messages with org IDs, token counts, and help URLs


//
// Fetches data from external APIs, throwing TRPC errors on failure: connection, HTTP and parsing.
//
// NOT server-only despite the name: four CSF entry points (AIX chat, model listing, Speex TTS,
// ASRx transcription) pull this into the browser bundle.
//

// JSON fetcher
export async function fetchJsonOrTRPCThrow<TOut extends object = object, TBody extends object | undefined | FormData = undefined>(config: _RequestConfig<TBody>): Promise<TOut> {
  return _fetchFromTRPC<TBody, TOut>(config, _jsonResponseParserOrThrow, 'json');
}

// Text fetcher
export async function fetchTextOrTRPCThrow<TBody extends object | undefined = undefined>(config: _RequestConfig<TBody>): Promise<string> {
  return _fetchFromTRPC<TBody, string>(config, async (response) => await response.text(), 'text');
}

// Response fetcher
export async function fetchResponseOrTRPCThrow<TBody extends object | undefined = undefined>(config: _RequestConfig<TBody>): Promise<Response> {
  return _fetchFromTRPC<TBody, Response>(config, async (response) => response, 'response');
}


type _RequestConfig<TBody extends object | undefined | FormData> = {
  url: string;
  headers?: HeadersInit;
  signal?: AbortSignal;
  name: string;
  throwWithoutName?: boolean; // when throwing, do not add the module name (the caller will improve the output)
  onHeaders?: (headers: Headers, status: number) => void; // optional callback to receive response headers
} & (
  | { method?: 'GET' /* in case of GET, the method is optional, and no body */ }
  | { method: 'POST'; body: TBody }
  | { method: 'PUT'; body: TBody }      // [fred-sync] added PUT
  | { method: 'DELETE'; body?: TBody }  // [Ollama] Violates the spec and has a body on DELETE requests
  );


//
// TRPCFetcherError - unified error for all fetch failures
//

/**
 * Error class for all _fetchFromTRPC failures, easy to pattern-match and retry.
 *
 * Is-a TRPCError: { code: 'BAD_REQUEST' | 'UNPROCESSABLE_CONTENT' | 'CLIENT_CLOSED_REQUEST'; message?: string; cause?: unknown; }
 *
 * This error gets thrown from all fetcher functions in this file (fetchJsonOrTRPCThrow, fetchTextOrTRPCThrow, fetchResponseOrTRPCThrow).
 *
 * TWO PATHS:
 * 1. UNHANDLED: If not caught, tRPC router automatically serializes and sends to client
 *    - see trpc.server.ts for error transformation, which adds the 3 extra fields below to the client
 * 2. HANDLED: If caught in server code (e.g., aix.router.ts), the structured fields can be used for decision-making:
 *    - category: 'abort' | 'connection' | 'http' | 'parse'
 *    - connErrorName: System error code (ECONNREFUSED, ETIMEDOUT, ENOTFOUND) for connection errors, or OUTBOUND_REFUSED_CODE for one we did not make
 *    - httpStatus: HTTP status code (503, 429, 502, etc.) for upstream HTTP errors
 *
 * RETRY PATTERN MATCHING:
 * - HTTP 429 → rate-limited profile (~50s); 529 → overloaded (~30s); 503/502 → transient (~7s); see RETRY_PROFILES in trpc.fetchers.retrier.ts
 * - Connection errors (category='connection', connErrorName present) → Retry with network profile (0.5-8s), but for OUTBOUND_REFUSED_CODE
 * - Abort/Parse (category='abort'/'parse') → Don't retry
 *
 * SECURITY NOTE:
 * - No `cause` field: Prevents leaking sensitive Error objects (stack traces, internal state) to client
 * - Error messages are sanitized via safeErrorString() before inclusion
 */
export class TRPCFetcherError extends TRPCError {
  public override readonly name = 'TRPCFetcherError';

  readonly category: TRPCFetcherErrorCategory;
  readonly connErrorName?: string; // [category='connection'] System error code (ECONNREFUSED, ETIMEDOUT, ENOTFOUND, etc.)
  readonly httpStatus?: number;    // [category='http'] HTTP status code (503, 429, 502, etc.)
  readonly httpErrorCode?: string; // [category='http'] machine-readable code from the upstream error body, when present (e.g. 'credit_balance_exhausted')
  readonly httpRetryAfterMs?: number; // [category='http'] the wait the upstream asked for, from the Retry-After headers, when present
  readonly httpErrorType?: string; // [category='http'] the error class or status name of the upstream error body (e.g. 'rate_limit_error', 'RESOURCE_EXHAUSTED'): names the error when no httpErrorCode does. Not a retry input
  readonly causeText?: string;     // [category='http'|'connection'] the failing side's own words, without our framing and advice, for a caller that writes its own report: the body text `message` quotes and the address it points at, or the runtime's error text, its cause and the host

  constructor(opts: {
    category: TRPCFetcherErrorCategory,
    connErrorName?: string,
    httpStatus?: number,
    httpErrorCode?: string,
    httpRetryAfterMs?: number,
    httpErrorType?: string,
    causeText?: string,
    // -> TRPCError fields (code, cause)
    // code?: TRPCError['code'], // removed because we decide it based on category
    // cause?: unknown, // removed for security / anti-leakage reasons
    // -> Error fields (message)
    message: string,
  }) {
    const code = // opts.code ? opts.code
      opts.category === 'parse' ? 'UNPROCESSABLE_CONTENT'
        : opts.category === 'abort' ? 'CLIENT_CLOSED_REQUEST'
          : 'BAD_REQUEST';
    super({ code, message: opts.message });

    this.category = opts.category;
    this.connErrorName = opts.connErrorName;
    this.httpStatus = opts.httpStatus;
    this.httpErrorCode = opts.httpErrorCode;
    this.httpRetryAfterMs = opts.httpRetryAfterMs;
    this.httpErrorType = opts.httpErrorType;
    this.causeText = opts.causeText;

    // Maintains proper prototype chain for instanceof checks
    Object.setPrototypeOf(this, TRPCFetcherError.prototype);
  }
}

/**
 * The wait the upstream asks for before a retry: `retry-after-ms` (Azure OpenAI, milliseconds), else `retry-after`
 * (OpenAI, Anthropic, Groq, Perplexity, OpenRouter: seconds; an HTTP date per RFC 9110 is accepted too).
 * Undefined when absent or invalid. On CSF the browser only shows headers the vendor lists in
 * Access-Control-Expose-Headers, so there this is often undefined and the retrier falls back to its own backoff.
 */
function _retryAfterMsFromHeaders(headers: Headers): number | undefined {
  const ms = Number(headers.get('retry-after-ms') ?? NaN);
  if (Number.isFinite(ms) && ms >= 0) return ms;
  const retryAfter = headers.get('retry-after')?.trim();
  if (!retryAfter) return undefined;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined;
  const dateMs = Date.parse(retryAfter);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - Date.now()) : undefined;
}

/**
 * The machine-readable code in the `error` member of an upstream error body, where each vendor puts it: the message
 * alone cannot tell a temporary 429 from a permanent one. Undefined when the body names none.
 */
function _upstreamErrorCode(error: any): string | undefined {
  const googleDetail = (type: string) => !Array.isArray(error?.details) ? undefined : error.details.find((d: any) => d?.['@type'] === `type.googleapis.com/google.rpc.${type}`);
  return [
    error?.details?.error_code,                               // [Anthropic]
    error?.code,                                              // [OpenAI and compatibles] - OpenRouter and Gemini put the HTTP status here
    error?.metadata?.limit_source,                            // [OpenRouter] the limit that tripped
    googleDetail('QuotaFailure')?.violations?.[0]?.quotaId,   // [Gemini] the tripped quota: window and tier
    googleDetail('ErrorInfo')?.reason,                        // [Gemini] other errors, e.g. API_KEY_INVALID
  ].find((code): code is string => typeof code === 'string');
}

/**
 * The text quoted from an upstream error body: all of it, but for [OpenRouter] its own 402. That is a credit refusal,
 * whose metadata is the message again: as a remedy with the same link, or once per endpoint tried (`previous_errors`),
 * with or without the limit that tripped. Quoted too, it would cut the message short. The message alone is whole.
 * A 402 that relays a provider's own error (`raw`) is not one: there the metadata is the only cause, and stays.
 */
function _upstreamErrorText(status: number, payload: any): string | null {
  const error = payload?.error;
  const creditRefusal = status === 402 && !!error?.metadata && error.metadata.raw === undefined && typeof error.message === 'string' && !!error.message;
  return creditRefusal ? error.message : safeErrorString(payload);
}

/** The error class of an upstream error body. Kept apart from the code: the retrier reads that, and a class must not change which failures are retried */
function _upstreamErrorType(error: any): string | undefined {
  return [
    error?.type,                                              // [Anthropic, OpenAI] e.g. 'rate_limit_error'
    error?.status,                                            // [Gemini] e.g. 'RESOURCE_EXHAUSTED'
  ].find((type): type is string => typeof type === 'string');
}

/**
 * @abort: aborted by client/signal
 * @connection: network/TCP errors before HTTP response
 * @http: upstream returned HTTP error (4xx, 5xx)
 * @parse: response parsing failed (malformed JSON, encoding issues)
 */
type TRPCFetcherErrorCategory =
  | 'abort'
  | 'connection'
  | 'http'
  | 'parse';


/**
 * Internal fetcher
 * - Parses errors on connection, http responses, and parsing
 * - Throws TRPCErrors (as this is used within tRPC procedures)
 */
async function _fetchFromTRPC<TBody extends object | undefined | FormData, TOut>(
  config: _RequestConfig<TBody>,
  responseParser: (response: Response) => Promise<TOut>,
  parserName: 'json' | 'text' | 'response',
): Promise<TOut> {

  const { url, method = 'GET', headers: configHeaders, name: moduleName, signal, throwWithoutName = false, onHeaders } = config;
  const body = 'body' in config ? config.body : undefined;

  // Cleaner url without query
  let debugCleanUrl, debugHost, hiddenHostname: string | undefined;
  try {
    const { protocol, pathname, host, hostname } = new URL(url);
    // an API key pasted into a host field: a single label opening with `sk-` or holding a long run with digits (names are words, or dotted)
    hiddenHostname = !hostname.includes('.') && /^sk-|(?=[a-z0-9]*\d)[a-z0-9]{20,}/.test(hostname) ? hostname : undefined;
    debugHost = hiddenHostname ? '(hidden: looks like an API key)' : host;
    debugCleanUrl = decodeURIComponent(`${protocol}//${debugHost}${pathname}`);
  } catch {
    // ...ignore
  }


  // 1. Fetch a Response object
  let response: Response;
  try {

    // handle FormData automatically; a binary body (Blob) goes as it is, anything else as JSON
    const isFormData = method === 'POST' && body instanceof FormData;
    const isBinary = body instanceof Blob;

    // prepare headers, DO NOT set Content-Type for FormData, let the browser do it
    const headers: HeadersInit | undefined = !configHeaders ? undefined : { ...configHeaders };
    if (isFormData && headers) {
      delete (headers as any)['Content-Type'];
      delete (headers as any)['content-type']; // case-insensitive check
    }
    // else if (body !== undefined && !isFormData && !(headers as any)['Content-Type'])
    //   (headers as any)['Content-Type'] = 'application/json';

    if (SERVER_DEBUG_WIRE)
      console.log('-> fetch:', debugGenerateCurlCommand(method, url, headers, body));

    // upstream request
    const request: RequestInit = {
      method,
      headers,
      body: body === undefined ? undefined : (isFormData || isBinary) ? body : JSON.stringify(body),
      signal,
    };

    // upstream FETCH
    // @throws DOMException.name=AbortError when the request is aborted by the user
    // @throws Error.name=ResponseAborted (Next.js) when the request is aborted (e.g. HMR)
    // @throws TypeError: network error occurred (URL invalid, invalid RequestInit, network error such as DNS failure or no connectivity or IP, etc.)
    // @throws OutboundRefusedError: the address, or one it redirects to, is not one this server connects to
    response = await outboundFetch(url, request);


    // optional response headers logging
    if (SERVER_DEBUG_FETCH_HEADERS) {
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => headers[key] = value);
      console.log(`[${method}] [${moduleName}] Response headers:`, headers);
    }

    // optional response headers callback (rate limits, etc.)
    onHeaders?.(response.headers, response.status);

  } catch (error: any) {

    const errorName: string = error?.name || 'UnknownError';
    const errorString = hiddenHostname ? 'fetch failed' : safeErrorString(error) || 'unknown fetch error'; // the runtime's text can quote the URL

    // 1. [shall be handled before] AbortError - user cancelled the request, signal?.aborted shall be true, or ResponseAborted in Next.js (when HMR or similar)
    if (['AbortError', 'ResponseAborted'].includes(errorName) /*|| (signal && signal.aborted)*/)
      throw new TRPCFetcherError({
        category: 'abort',
        message: (!throwWithoutName ? `[${moduleName} cancelled]: ` : '')
          + (errorString || 'This operation was aborted.'),
        // cause: error,
      });

    // 2. An address this server does not connect to: no connection was made
    if (error instanceof OutboundRefusedError) {
      if (SERVER_DEBUG_WIRE || SERVER_LOG_FETCHERS_ERRORS)
        console.log(`[${method}] [${moduleName} network issue]: ${OUTBOUND_REFUSED_CODE} -> ${debugCleanUrl || url}`);
      throw new TRPCFetcherError({
        category: 'connection',
        connErrorName: OUTBOUND_REFUSED_CODE,
        causeText: `${error.message} - host: ${debugHost}`,
        message: (!throwWithoutName ? `[${moduleName} network issue]: ` : '')
          + `Could not connect: ${error.message}. \n\nRefused -> ${debugCleanUrl || debugHost} \nFor a service on your own computer or network, turn on Direct Connection in its settings: the browser then calls it, not the server.`,
      });
    }

    // 3. TypeError - network/connection error

    // Resolve Technical details about the Cause - Heuristic
    const _cause = !error || !(error instanceof Error) || !('cause' in error) ? null : error.cause ?? null;
    const causeName = !_cause || !(_cause instanceof Error) ? null : _cause.name ?? null;
    const causeCode = !_cause || !(_cause instanceof Error || typeof _cause === 'object') ? null : (_cause as any).code ?? null;
    // [Node] a DNS failure names the host: 'getaddrinfo ENOTFOUND <host>'
    const causeMessage = hiddenHostname ? safeErrorString(_cause)?.replaceAll(hiddenHostname, debugHost!) : safeErrorString(_cause);
    // const causeMessage = !_cause ? null : causeName === 'AggregateError' ? safeErrorString(_cause) : _cause?.toString() || safeErrorString(_cause) || null;
    const connErrorName = causeCode || causeName || errorName;

    // decide whether to show the URL
    const prettyShowUrl = [
      'ConnectTimeoutError',      // timeout connecting to server - cause Name
      'UND_ERR_CONNECT_TIMEOUT',  // timeout connecting to server - cause Code
      'ENOTFOUND',                // DNS failure
      'ECONNREFUSED',             // connection refused (e.g. connecting to localhost from a public server) - often an AggregateError
      'EHOSTUNREACH',             // when I unplug the network cable
      // not verified, but likely:
      'ETIMEDOUT',                // connection timed out
      'ECONNRESET',               // connection reset by peer
    ].includes(connErrorName) || [
      // Vercel: _cause is always null, need to match the message text
      'network connection lost.',
      'connect timeout error',
      'internal error',           // very obscure and generic Vercel edge Error.message
    ].includes(errorString.toLowerCase());

    // NOTE: This may log too much - for instance a 404 not found, etc.. - so we're putting it under the flag
    //       Consider we're also throwing the same, so there will likely be further logging.
    if (SERVER_DEBUG_WIRE || SERVER_LOG_FETCHERS_ERRORS) {
      if ((prettyShowUrl || hiddenHostname) && !SERVER_DEBUG_WIRE)
        // expected user-misconfig (unreachable/wrong URL, a key as host): compact line, no raw error objects - the thrown error carries the full message to the client
        console.log(`[${method}] [${moduleName} network issue]: ${connErrorName} -> ${debugCleanUrl || url}`);
      else
        console.log(`[${method}] [${moduleName} network issue]: "${errorString}"`, { error, _cause, debugCleanUrl, urlShown: prettyShowUrl });
    }

    // -> throw Connection error: will be a 400 (BAD_REQUEST), with preserved cause
    let connectionMessage: string;
    if (isBrowserNetworkError(error)) {
      // [CSF] a browser fetch failure carries no cause (offline, an extension, CORS, an opaque 401 look the same): name the host and the candidates
      connectionMessage = `Could not connect to ${debugHost || 'the service'}: ${_period(errorString)}`
        + (isBrowserOffline() ? ' You appear to be offline.'
          : ' The browser hides the cause: offline, a blocking extension, or the service refusing browser requests (CORS; some services do this for an invalid API key).');
    } else {
      connectionMessage = `Could not connect: ${_period(errorString)}`;
      if (causeMessage)
        connectionMessage += ` \nTechnical cause: ${_period(causeMessage)}`;
      if (prettyShowUrl)
        connectionMessage += ` \n\nThe app's server could not reach -> ${debugCleanUrl} \nCheck the address and that the service is running. A local or private address is reachable only from the server's own machine or network.`;
    }
    // the host goes along unless the runtime named it already (a DNS cause does)
    const hostNamed = !!debugHost && [errorString, causeMessage].some(text => text?.includes(debugHost));
    throw new TRPCFetcherError({
      category: 'connection',
      connErrorName: connErrorName,
      causeText: [errorString, causeMessage, debugHost && !hostNamed && `host: ${debugHost}`].filter(Boolean).join(' - '),
      message: (!throwWithoutName ? `[${moduleName} network issue]: ` : '') + connectionMessage,
      // cause: _cause,
    });
  }


  // 2. Check for non-200s
  // These are the MOST FREQUENT errors, application level response. Such as:
  //  - 400 when requesting an invalid size to Dall-E-3, etc..
  //  - 403 when requesting a localhost URL from a public server, etc..
  if (!response.ok) {

    // parse status and potential payload (frequently contain error details)
    let notOkayPayload: any | null = await response.text().catch(() => null);
    try {
      if (notOkayPayload)
        notOkayPayload = JSON.parse(notOkayPayload) as string;
    } catch {
      // ...ignore
    }

    // [logging - HTTP error] candidate for the logging system
    const s: number = response.status;
    let payloadString = _upstreamErrorText(s, notOkayPayload);
    let bodyText: string | undefined; // the body text before our framing
    if (payloadString) {
      // [Gemini] some 403 bodies quote the caller's API key: keep it out of logs and messages
      payloadString = payloadString.replace(/AIza[\w-]{35}/g, 'AIza...');
      // truncate
      if (payloadString.length > UPSTREAM_TEXT_MAX)
        payloadString = payloadString.slice(0, UPSTREAM_TEXT_MAX) + '...';
      bodyText = payloadString;
      // frame
      const inferredType = _inferTextPayloadType(payloadString);
      if (inferredType)
        payloadString = `The data looks like ${inferredType}: \n\n"${payloadString}"`;
      else
        payloadString = '"' + payloadString + '"';
    }

    if (SERVER_DEBUG_WIRE || SERVER_LOG_FETCHERS_ERRORS)
      console.log(`[${method}->${parserName}] [${moduleName} issue] (http ${s}, ${response.statusText}):`, { url: debugCleanUrl || url, responseOk: response.ok, notOkayPayload: payloadString || notOkayPayload });

    // the URL is the likely cause, unless the vendor itself answered and named another one
    const urlIsLikelyCause = (s === 404 || (s === 403 && !url.includes('bedrock') /* just a tad more silence */) || s === 502) && !_upstreamGaveReason(notOkayPayload);

    // -> throw HTTP error: will be a 400 (BAD_REQUEST), with preserved status
    throw new TRPCFetcherError({
      category: 'http',
      httpStatus: s,
      httpErrorCode: _upstreamErrorCode(notOkayPayload?.error),
      httpRetryAfterMs: _retryAfterMsFromHeaders(response.headers),
      httpErrorType: _upstreamErrorType(notOkayPayload?.error),
      causeText: _httpCauseText(bodyText, urlIsLikelyCause ? debugCleanUrl : undefined),
      message: (throwWithoutName ? '' : `[${moduleName} issue]: `)
        + `Upstream responded with HTTP ${s} ${response.statusText}`
        + (payloadString ? `: \n${payloadString}` : '')
        // Custom hints for common issues from select providers
        + (s === 403 && moduleName === 'Gemini' && payloadString?.includes('Requests from referer') ? ' \n\nGemini: Check API key restrictions in Google Cloud Console' : '')
        + (s === 401 ? ' \n\nThe service refused access: check the API key.' : '')
        + (urlIsLikelyCause ? ` \n\nCheck that this is the API address of the service, not a website -> ${debugCleanUrl}` : ''),
      // cause: payload, // NOT an Error - do not use even to preserve original error payload as cause
    });
  }


  // 3. Safe Parse
  let value: TOut;
  try {
    value = await responseParser(response);
  } catch (error: any) {

    // [logging - Parsing error] candidate for the logging system
    if (SERVER_DEBUG_WIRE || SERVER_LOG_FETCHERS_ERRORS) {
      // WARN because we want to understand if something is wrong with the upstream APIs, otherwise HTTP errors are expected and simply logged
      console.warn(`[${method}] [${moduleName}]: (${parserName} parsing error): ${error?.name}`, { error, url: debugCleanUrl || url });
    }

    // Forward already processed Parsing error, adding the module name if required
    if (error instanceof TRPCFetcherError)
      throw throwWithoutName ? error : new TRPCFetcherError({
        category: error.category,
        connErrorName: error.connErrorName,
        httpStatus: error.httpStatus,
        message: `[${moduleName} parsing issue]: ${error.message}`
          + ` \n\nCheck that this is the API address of the service, not a website -> ${debugCleanUrl}`,
        // cause: error.cause, // REMOVE the cause
      });

    // -> wrap other PARSING ERRORS / ABORTS
    throw new TRPCFetcherError({
      category: !!error && (error as any)?.name === 'AbortError' ? 'abort' : 'parse',
      message: (throwWithoutName ? '' : `[${moduleName} parsing issue]: `)
        + `Error reading ${parserName} data: ${safeErrorString(error) || 'unknown error'}`,
      // cause: error,
    });
  }

  return value;
}


// --- Utilities ---

/**
 * JSON Response parser with improved error messages due to fragile responses
 */
async function _jsonResponseParserOrThrow(response: Response) {
  let text = '';
  try {
    // @throws: AbortError (a DOMException.name, request aborted)
    // @throws: TypeError (operation could not be performed: body locked, decoding error for instance due to Content-Encoding mismatch)
    text = await response.text();

    // @throws: SyntaxError (malformed JSON)
    return JSON.parse(text) as any;
  } catch (error) {

    // 2. JSON.parse errors
    if (error instanceof SyntaxError) {

      // specialize by error message
      const { message: errorMessage } = error;
      const contentType = response.headers?.get('content-type')?.toLowerCase() || '';
      const contentTypeInfo = contentType && !contentType.includes('application/json') ? ` (Content-Type: ${contentType})` : '';

      // 2.A JSON incomplete / empty
      if (errorMessage === 'Unexpected end of JSON input')
        throw new TRPCFetcherError({
          category: 'parse',
          message: (text?.length ? 'Incomplete JSON response' : 'Empty response while expecting JSON') + contentTypeInfo,
          // cause: error,
        });

      // 2.B NOT JSON
      if (errorMessage.startsWith('Unexpected token')) {
        const inferredType = _inferTextPayloadType(text);
        throw new TRPCFetcherError({
          category: 'parse',
          message: `Expected JSON data but received ${inferredType ? inferredType + ', likely an error page' : 'NON-JSON content'}${contentTypeInfo}:`
            + ` \n\n"${text.length > 480 ? text.slice(0, 480) + '...' : text}"`,
          // cause: error,
        });
      }

      // 2.C Other SyntaxError
      throw new TRPCFetcherError({
        category: 'parse',
        message: `Error parsing JSON data${contentTypeInfo}: ${safeErrorString(error) || 'unknown error'}`,
        // cause: error,
      });

    }

    // 1. response.text(): AbortError (shall have been dealt with already) or TypeError
    throw new TRPCFetcherError({
      category: !!error && (error as any)?.name === 'AbortError' ? 'abort' : 'parse', // note: the second may as well be 'connection' but let's make it 'parse' for safety, so it's not retried
      message: `Error reading JSON data: ${safeErrorString(error) || 'unknown error'}`,
      // cause: error,
    });

  }
  // unreachable
}

/**
 * Whether an error body is the vendor's own error that names a cause (model, region, content blocks): its errors come in an
 * `error` member. One that says only "not found" names none - OpenRouter answers a wrong base path that way.
 */
function _upstreamGaveReason(payload: any): boolean {
  const error = payload?.error ?? payload?.detail; // detail: RFC 9457 problem details (AssemblyAI)
  if (!error) return false;
  const text = typeof error === 'string' ? error : typeof error.message === 'string' ? error.message : '';
  return !/^not found\.?$/i.test(text.trim());
}

/** The body text, then the address the message points at: a self-hoster needs it, so the body is cut to leave it room within the bound */
function _httpCauseText(bodyText: string | undefined, url: string | undefined): string | undefined {
  if (!url) return bodyText || undefined;
  if (!bodyText) return url;
  const bodyRoom = UPSTREAM_TEXT_MAX - url.length - ' - '.length;
  const body = bodyText.length <= bodyRoom ? bodyText : bodyText.slice(0, Math.max(0, bodyRoom - 3)) + '...';
  return `${body} - ${url}`;
}

function _period(s: string) {
  return s?.trimEnd().endsWith?.('.') ? s : s + '.';
}

function _inferTextPayloadType(payload?: string) {
  if (!payload || typeof (payload as unknown) !== 'string')
    return;

  const lcText = payload.trim().toLowerCase();
  if (['<html', '<!doctype'].some(tag => lcText.startsWith(tag)))
    return 'HTML';
  else if (['<?xml', '<rss', '<feed', '<xml'].some(tag => lcText.startsWith(tag)))
    return 'XML';
  else if (['<div', '<span', '<p', '<script', '<br', '<body', '<head', '<title'].some(tag => lcText.startsWith(tag)))
    return 'HTML-like';
  else if (lcText.startsWith('{') || lcText.startsWith('['))
    return 'malformed JSON';
}
