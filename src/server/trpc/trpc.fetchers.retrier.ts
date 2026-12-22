import { OUTBOUND_REFUSED_CODE } from '~/server/outbound';
import { TRPCFetcherError } from '~/server/trpc/trpc.router.fetchers';
import { delayOrAbort } from '~/common/util/abortUtils';


const AIX_DEBUG_SERVER_RETRY = true;

// An upstream Retry-After is honored while the waits of one connect loop add up to this much; past it we give up at once.
// Two minutes: a per-minute window can ask for up to 60s, and N Beam rays sharing it often need a second round. Longer than
// the blind backoff budgets because this wait is informed - the upstream said when the retry will work.
const RETRY_AFTER_BUDGET_MS = 120_000;

/**
 * Retry schedules, keyed by the class of the failure. One table for both retriers: the HTTP connect
 * retrier below, and the in-band operation retrier (chatGenerate.operation-retry.ts) which classifies
 * mid-stream provider errors to an HTTP-equivalent status and looks the class up here (upstreamRetryProfile).
 *
 * Budgets follow what each failure needs to clear, each retrier on its own: a blip clears in seconds, load shedding
 * in tens of seconds, a rate limit when its per-minute window rolls. Fewer, longer waits on rate limits: failed
 * requests can count against the limit. Both retriers heartbeat through the wait. `label` is what the user reads.
 */
type RetryProfile = {
  label: string;        // what the user reads in the retry status
  baseDelayMs: number;
  maxDelayMs: number;
  jitterFactor: number;
  maxAttempts: number;
  calm?: true;          // the condition is expected, not a fault: the client renders the status without alarm
};

const RETRY_PROFILES = {
  // network/DNS failures (never connected) -> fast retry
  network: {
    label: 'Connection issue',
    baseDelayMs: 500,
    maxDelayMs: 8000,
    jitterFactor: 0.25,
    maxAttempts: 3,      // 3 attempts total: immediate, then retry at ~0.5s, ~1s
  },
  // transient server faults (502, 503, in-band 5xx) -> a blip clears in seconds, or it's not clearing
  transient: {
    label: 'Temporary provider error',
    baseDelayMs: 1000,
    maxDelayMs: 10000,
    jitterFactor: 0.5,    // 50% randomization
    maxAttempts: 4,      // 4 attempts total: immediate, then retry at ~1s, ~2s, ~4s (~7s budget)
  },
  // overloaded (529, 503 "overloaded") -> the provider is shedding load, it clears in tens of seconds
  overloaded: {
    label: 'Provider is busy',
    baseDelayMs: 1000,
    maxDelayMs: 15000,
    jitterFactor: 0.25,
    maxAttempts: 6,      // 6 attempts total: immediate, then retry at ~1s, ~2s, ~4s, ~8s, ~15s (~30s budget)
  },
  // rate limited (429) -> per-minute windows: cover most of a minute, in few attempts (#1210, #1099)
  rateLimited: {
    label: 'Provider rate limit',
    baseDelayMs: 2000,
    maxDelayMs: 20000,
    jitterFactor: 0.25,   // N Beam rays hit the same limit at once: spread them
    maxAttempts: 6,      // 6 attempts total: immediate, then retry at ~2s, ~4s, ~8s, ~16s, ~20s (~50s budget)
  },
  // [OpenAI] flex tier (service_tier 'flex') out of capacity, body code 'resource_unavailable' (#1211): a best-effort tier
  // being busy is expected, not a fault - a few spaced retries catch a gap, then the vendor text names the way out (standard tier)
  flexBusy: {
    label: 'Flex tier busy',
    baseDelayMs: 2000,
    maxDelayMs: 10000,
    jitterFactor: 0.25,   // N Beam rays hit the shortage at once: spread them
    maxAttempts: 4,      // 4 attempts total: immediate, then retry at ~2s, ~4s, ~8s (~14s budget)
    calm: true,
  },
  // [OpenRouter] 402 'openrouter_in_flight_budget': the credits are held by the account's other requests in flight
  inFlightBudget: {
    label: 'Credits held by other requests',
    baseDelayMs: 5000,
    maxDelayMs: 10000,
    jitterFactor: 0.25,
    maxAttempts: 3,      // 3 attempts total: immediate, then retry at ~5s, ~10s (~15s budget)
    calm: true,
  },
} as const satisfies Record<string, RetryProfile>;

/**
 * Class of a retryable failure from its HTTP(-equivalent) status, or from the upstream body code when one names a
 * condition with a profile of its own. Used by the connect retrier (real status and body code) and by the in-band
 * operation retrier (status the parser assigned to a mid-stream error, and its code).
 * The in-band callers already established the error is transient, hence the fallback.
 */
export function upstreamRetryProfile(httpStatus?: number, upstreamCode?: string): RetryProfile {
  if (upstreamCode === 'resource_unavailable') return RETRY_PROFILES.flexBusy;
  return httpStatus === 429 ? RETRY_PROFILES.rateLimited
    : httpStatus === 529 ? RETRY_PROFILES.overloaded
      : RETRY_PROFILES.transient;
}

/**
 * Backoff for the wait before `attemptNumber + 1`: exponential from the profile base, capped, with symmetric jitter.
 */
export function upstreamRetryBackoffMs(profile: RetryProfile, attemptNumber: number): number {
  let delayMs = Math.min(profile.baseDelayMs * Math.pow(2, attemptNumber - 1), profile.maxDelayMs);
  if (profile.jitterFactor > 0) {
    const jitterRange = delayMs * profile.jitterFactor;
    delayMs = Math.round(delayMs + (Math.random() * 2 - 1) * jitterRange); // ±jitterRange
  }
  return Math.max(1, delayMs);
}

/**
 * 429 errors matching these patterns are NOT retried - they indicate permanent
 * conditions (billing, quota, access) that won't resolve on their own.
 * Tested against the full TRPCFetcherError.message (which includes the module prefix).
 */
const _429_RETRY_DENYLIST: { test: string | RegExp; label: string }[] = [
  // Quota/billing exhausted - user needs to add credits or upgrade plan
  { test: /quota|billing/i, label: 'quota/billing' },
  // [OpenAI] Request too large for model's TPM limit - e.g. "Request too large for o3 ... Limit 30000, Requested 56108"
  { test: /request too large|limit \d+, requested \d+/i, label: 'request-too-large' },
  // [Anthropic research preview] Zero rate limit - org doesn't have access to the model
  { test: /rate limit of 0 (?:fast mode )?input tokens per minute/, label: 'zero-rate-limit (no model access)' },
  // [Z.ai] Insufficient balance - prepaid credits exhausted
  { test: 'Insufficient balance or no resource package', label: 'insufficient-balance (Z.ai)' },
  // [Sakana.ai / OpenAI-compat] Prepaid credit balance exhausted - user must add credits.
  // Upstream 429 body: {"error":{"message":"Prepaid credit balance is exhausted","type":"usage_limit_reached",...}}
  { test: 'credit balance is exhausted', label: 'credit-exhausted (Sakana.ai)' },
  // [OpenRouter] Daily request cap on ':free' models - resets at day end, not within the minute.
  // Upstream 429 body: {"error":{"message":"Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day","code":429,...}}
  { test: 'free-models-per-day', label: 'free-models-per-day (OpenRouter)' },
];


/**
 * 429 upstream error codes that are NOT retried: spend caps and exhausted credits share the 429 status (and for
 * Anthropic the error type too) with temporary rate limits, and their messages carry no common wording.
 * Tested against TRPCFetcherError.httpErrorCode.
 * - OpenAI: https://developers.openai.com/api/docs/guides/error-codes
 * - Anthropic: https://platform.claude.com/docs/en/api/rate-limits (sent without a retry-after header)
 */
const _429_RETRY_DENY_CODES: readonly string[] = [
  'credit_balance_exhausted',            // [OpenAI] no prepaid credits remaining
  'organization_spend_limit_exceeded',   // [OpenAI] org monthly spend limit
  'project_spend_limit_exceeded',        // [OpenAI] project monthly spend limit
  'api_key_spend_limit_exceeded',        // [OpenAI] API key spend limit
  'organization_usage_limit_exceeded',   // [OpenAI] OpenAI-assigned monthly usage limit
  'enforced_spend_limit_reached',        // [Anthropic] usage tier monthly spend cap
];

/**
 * Determines if a dispatch error is retryable and which profile to use.
 */
function _selectRetryProfile_fromTRPCFetcherError(error: TRPCFetcherError): RetryProfile | null {
  if (error.category === 'connection')
    return error.connErrorName === OUTBOUND_REFUSED_CODE ? null // we did not connect, and never will
      : RETRY_PROFILES.network; // DNS, TCP, timeouts, ... doesn't connect

  if (error.category === 'http' && error.httpStatus) {
    if (error.httpErrorCode === 'openrouter_in_flight_budget')
      return RETRY_PROFILES.inFlightBudget; // a 402 that clears by itself; every other 402 is not retried

    // 429 Too Many Requests: distinguish quota errors (don't retry) from rate limits (retry)
    if (error.httpStatus === 429) {
      // Denylist by upstream code: permanent conditions the message wording does not reveal
      if (error.httpErrorCode && _429_RETRY_DENY_CODES.includes(error.httpErrorCode)) {
        if (AIX_DEBUG_SERVER_RETRY)
          console.log(`[fetchers.retrier] 429 not retryable: ${error.httpErrorCode}`);
        return null;
      }

      // Denylist: 429 errors that should NOT be retried (user action required, or request won't change)
      const denyMatch = _429_RETRY_DENYLIST.find(({ test }) =>
        typeof test === 'string' ? error.message.includes(test) : test.test(error.message),
      );
      if (denyMatch) {
        if (AIX_DEBUG_SERVER_RETRY)
          console.log(`[fetchers.retrier] 429 not retryable: ${denyMatch.label}`);
        return null;
      }
      // temporary rate limit, or a condition of its own named by the body code (flex tier busy, #1211)
      return upstreamRetryProfile(error.httpStatus, error.httpErrorCode);
    }

    // 529 Overloaded (Anthropic)
    if (error.httpStatus === 529)
      return RETRY_PROFILES.overloaded;

    // retriable server errors
    const retryCodes = [
      503, // Service Unavailable <- main one to retry
      502, // Bad Gateway
    ];
    if (retryCodes.includes(error.httpStatus)) {
      // [Gemini] 503 "The model is overloaded. Please try again later." is load shedding wearing a 503
      if (error.httpStatus === 503 && /overloaded/i.test(error.message))
        return RETRY_PROFILES.overloaded;
      return RETRY_PROFILES.transient;
    }
  }

  return null;
}


/**
 * Describes a retry attempt.
 */
export type RetryAttempt = {
  reason: string; // user-facing, from the retry profile
  attempt: number; // 2, 3, ...maxAttempts
  maxAttempts: number;
  phase: 'waiting' | 'started' | 'gave-up'; // what the call announces: the wait before the attempt, the attempt beginning, no attempts left
  delayMs: number; // the wait; -1 with 'gave-up'
  causeHttp?: number;
  causeConn?: string;
  calm?: true; // from the retry profile: an expected condition, rendered without alarm
};


/**
 * Creates a retryable promise that attempts the operation with exponential backoff.
 *
 * This returns a single promise that internally handles all retry attempts,
 * allowing it to be used with the existing heartbeatsWhileAwaiting pattern.
 *
 * Features:
 * - Exponential backoff: delay * 2^(attempt-1), capped at maxDelay
 * - Jitter: ±25% for network errors, ±50% for server errors (prevents thundering herd)
 * - Heartbeat safe: All delays capped at 10s to prevent connection timeouts
 *
 * @param operationFn The operation to retry (must be repeatable/idempotent)
 * @param abortSignal Signal to cancel retries
 * @param onRetryAttempt Optional callback invoked once per `phase`: when the wait before a retry begins, when that attempt begins, and when no attempts are left
 * @param options.noRetry run the operation once and rethrow its error as is: for operations that must not repeat (a POST that starts a billable run)
 * @returns Promise that resolves with the successful result or rejects with the final error
 */
export async function fetchWithAbortableConnectionRetry<T>(operationFn: () => Promise<T>, abortSignal: AbortSignal, onRetryAttempt?: (retryInfo: RetryAttempt) => void, options?: { noRetry?: boolean }): Promise<T> {
  if (options?.noRetry)
    return operationFn();

  let attemptNumber = 1;
  let waitedMs = 0;

  while (true) {
    try {

      // normal attempt, expecting success and setting the promise value
      const result = await operationFn();
      if (AIX_DEBUG_SERVER_RETRY && attemptNumber > 1)
        console.log(`[fetchers.retrier] ✅ Success after ${attemptNumber} attempts`);
      return result;

    } catch (error: any) {

      // aborted: forward the error immediately
      if (abortSignal.aborted) {
        if (AIX_DEBUG_SERVER_RETRY)
          console.log(`[fetchers.retrier] ⛔ User aborted at attempt ${attemptNumber}`);
        throw error;
      }

      // Only a TRPCFetcherError says how the request failed, and fetchResponseOrTRPCThrow wraps every fetch failure in one
      // (abort, connection, HTTP status, parse). Anything else is rethrown without a retry, and named in the log:
      // whatever a customConnect throws around its own fetch is a bug to fix there
      if (!(error instanceof TRPCFetcherError)) {
        // NOTE: this is here so we can aggregate statistics on this in the next month or so, then we know how to subclass/silence this
        console.warn(`[fetchers.retrier] ⚠️ Not a TRPCFetcherError, not retried: ${error?.name || typeof error}`, { error });
        throw error;
      }

      // check if error is retryable
      const rp = _selectRetryProfile_fromTRPCFetcherError(error);

      // not retryable
      if (!rp) {
        // disabled: this verdict repeats, on every failure, what the fetcher and the caller already log
        // if (AIX_DEBUG_SERVER_RETRY) {
        //   const errorInfo = `(${error.category}${error.httpStatus ? `, HTTP ${error.httpStatus}` : ''})`;
        //   console.log(`[fetchers.retrier] ❌ Not retryable ${errorInfo}}`); // removing the duplicate error message
        //   // console.log(`[fetchers.retrier] ❌ Not retryable ${errorInfo}: ${error?.message || error}`);
        // }
        throw error;
      }

      // build partial retry notification attempt - without `attempt`: the attempts made when giving up, the attempt about to run otherwise
      const retryAttempt: Omit<RetryAttempt, 'attempt' | 'delayMs' | 'phase'> = {
        reason: rp.label,
        maxAttempts: rp.maxAttempts,
        ...(error.httpStatus ? { causeHttp: error.httpStatus } : undefined),
        causeConn: error.category,
        ...(rp.calm && { calm: true }),
      };

      // exhausted attempts - logged, not warned: the caller logs the failure it gets back, at its own level
      if (attemptNumber >= rp.maxAttempts) {
        if (AIX_DEBUG_SERVER_RETRY) {
          const errorInfo = `(${error.category}${error.httpStatus ? `, HTTP ${error.httpStatus}` : ''})`;
          console.log(`[fetchers.retrier] ⚠️ All ${rp.maxAttempts - 1} retry attempts exhausted ${errorInfo}`);
        }
        // gave up after `attemptNumber` total attempts (incl. the original); delayMs -1 says the same to a client older than `phase`
        onRetryAttempt?.({ ...retryAttempt, attempt: attemptNumber, delayMs: -1, phase: 'gave-up' });
        throw error;
      }

      // log retry decision with error details
      if (AIX_DEBUG_SERVER_RETRY) {
        const errorInfo = `(${error.category}${error.httpStatus ? `, HTTP ${error.httpStatus}` : ''})`;
        console.log(`[fetchers.retrier] 🔄 Retryable error ${errorInfo} - ${rp.label}`);
      }

      // The upstream's own wait (Retry-After) beats our schedule: a retry before it fails, and failed requests can count
      // against the limit. Past this loop's budget it is not worth holding the user: the upstream message says when to come back.
      const retryAfterMs = rp === RETRY_PROFILES.inFlightBudget ? undefined : error.httpRetryAfterMs; // [OpenRouter] a fixed 120s, not when credits free up
      if (retryAfterMs !== undefined && waitedMs + retryAfterMs > RETRY_AFTER_BUDGET_MS) {
        if (AIX_DEBUG_SERVER_RETRY)
          console.log(`[fetchers.retrier] ❌ Not retrying: upstream asks to wait ${Math.round(retryAfterMs / 1000)}s (waited ${Math.round(waitedMs / 1000)}s so far)`);
        throw error;
      }

      // exponential backoff with jitter; with a Retry-After: never earlier than asked (jitter upward only), never faster than our own schedule
      const backoffMs = upstreamRetryBackoffMs(rp, attemptNumber);
      const delayMs = retryAfterMs === undefined ? backoffMs
        : Math.max(backoffMs, Math.round(retryAfterMs * (1 + Math.random() * rp.jitterFactor)));
      waitedMs += delayMs;

      attemptNumber++;
      if (AIX_DEBUG_SERVER_RETRY)
        console.log(`[fetchers.retrier] 🔄 -> Retrying attempt ${attemptNumber - 1}/${rp.maxAttempts - 1} after ${delayMs}ms delay`);

      // let the caller know about the retry attempt: its wait begins...
      onRetryAttempt?.({ ...retryAttempt, attempt: attemptNumber, delayMs, phase: 'waiting' });

      // abortable wait
      if (await delayOrAbort(delayMs, abortSignal) === 'aborted')
        throw error;

      // ...then the attempt begins: nothing else tells the caller that the wait is over, until the attempt answers
      onRetryAttempt?.({ ...retryAttempt, attempt: attemptNumber, delayMs, phase: 'started' });

      // -> loop continues for next attempt
    }
  }
}