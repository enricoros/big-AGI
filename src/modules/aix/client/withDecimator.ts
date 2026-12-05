import type { MaybePromise } from '~/common/types/useful.types';
import { runAfterThisTask } from '~/common/util/eventLoopUtils';
import { Is } from '~/common/util/pwaUtils';

// configuration
// 15/12 updates per second works well for 60Hz displays (a single chat updates every 4/5 frames), scaling down with the square root of the parallel streams
const DECIMATOR_BASE_FPS = Is.Desktop ? 15 : 12; // fewer updates on mobile
// we keep a space of at least 20ms between calls, to avoid blocking the UI; hopefully this is good for older systems too
const DECIMATOR_MIN_IDLE_MS = 20;
// minimum number of un-decimated calls (e.g. setting model name, or stats) -- IN ADDITION TO THE FIRST ONE (!)
const DECIMATOR_MIN_FREE_PASSES = 1;
// schedule deadline past the next allowed time to prefer sync updates
const DECIMATOR_DEADLINE_BUFFER_FACTOR = Is.Desktop ? 0.25 : 0.5;
// enable console logging
const DEBUG_DECIMATOR = false;


/**
 * Higher-order function that applies decimation to the provided callback.
 * Preserves the same signature as the input function.
 *
 * Enhanced to prevent lost updates with deadline scheduling for decimated calls.
 *
 * An update is timed through the task it runs in (see runUpdate): `fn` must apply its change, a store set, before its
 * first await.
 *
 * @param throttleUnits 0: disable, 1: default throttle (15Hz desktop/12Hz mobile), 2+ reduce frequency with the square root
 * @param debugErrorPrefix string to print if the wrapped function throws an error
 * @param fn The function to be decimated
 * @returns A new function with the same signature that applies decimation
 */
export function withDecimator<T extends (...args: any[]) => MaybePromise<void>>(throttleUnits: number, debugErrorPrefix: string, fn: T): T & { dispose?: () => void } {

  // no decimation if throttle is disabled
  if (!throttleUnits) return fn;

  const unitDelayMs = 1000 / DECIMATOR_BASE_FPS;
  const intervalMs = throttleUnits > 1 ? Math.round(unitDelayMs * Math.sqrt(throttleUnits)) : unitDelayMs;

  // state
  let creationTime = Date.now();
  let holdUntil = creationTime - 1;
  let inFlight = 0; // updates that ran, in a task that is not over yet (see runUpdate)
  let freePasses = DECIMATOR_MIN_FREE_PASSES;
  let isDisposed = false;

  // deadline state
  let deadlineUntil = 0;
  let deadlineTimer: NodeJS.Timeout | null = null;
  let deadlineArgs: Parameters<T> | null = null;
  let deadlineContext: any = undefined; // preserve 'this' context

  const clearDeadline = () => {
    if (!deadlineTimer) return;
    deadlineUntil = 0;
    clearTimeout(deadlineTimer);
    deadlineTimer = null;
    deadlineArgs = null;
    deadlineContext = undefined;
  };

  /**
   * Runs an update. `fn` is the small part of it: its store set schedules the React render in a microtask, and the rest
   * of the network chunk's particles are processed right after it, all in the same task. So the update is in flight
   * until the event loop reaches a later task, and until then this stream does not update again: a render slower than
   * the hold would otherwise run once per particle of the chunk, in one task as long as particles x render (#1255).
   *
   * The hold is the interval from the start of the update, and at least the idle space from its end. It is set before
   * the call, so an update that throws stays decimated.
   */
  const runUpdate = (tStart: number, context: any, args: Parameters<T>): MaybePromise<void> => {
    holdUntil = Math.round(tStart + intervalMs);
    inFlight++;
    runAfterThisTask(() => {
      inFlight--;
      const tOver = Date.now();
      if (DEBUG_DECIMATOR && tOver - tStart > intervalMs)
        console.log(` - !decimate: WARNING, the update took ${tOver - tStart} ms, over the ${intervalMs} ms interval`);
      holdUntil = Math.max(holdUntil, tOver + DECIMATOR_MIN_IDLE_MS);
    });
    return fn.call(context, ...args); // preserves the caller's 'this'
  };

  const decimatedFn = (function(this: any, ...args: Parameters<T>): Promise<void> {
    if (isDisposed) return Promise.resolve();

    const tCall = Date.now();

    // SYNC CALL PATH: past the holding period with no update in flight, or using a free pass
    const isAllowed = tCall >= holdUntil && !inFlight;
    if (isAllowed || freePasses > 0) {

      // clear pending deadline, if any
      clearDeadline();

      // consume free pass
      if (!isAllowed) {
        freePasses--;
        // if (DEBUG_DECIMATOR)
        //   console.log(` -  decimate: FREE_PASS used, ${freePasses} remaining`);
      }

      // run
      if (DEBUG_DECIMATOR)
        console.log(` -> decimate: CALL, ${isAllowed ? `${tCall - holdUntil}+` : 'FREE_PASS'}, at ${tCall - creationTime} ms`);

      return Promise.resolve(runUpdate(tCall, this, args));
    }

    // DEADLINE CALL PATH: schedule for later

    deadlineArgs = args;
    deadlineContext = this; // capture 'this' context

    // already scheduled, just update args and skip
    if (deadlineTimer) {
      if (DEBUG_DECIMATOR)
        console.log(` -  decimate: skip, ${holdUntil - tCall} AHEAD, ${deadlineUntil - tCall} to timer`);
      return Promise.resolve();
    }

    // schedule for post-hold execution, to prioritize sync updates
    deadlineUntil = holdUntil + Math.round(intervalMs * DECIMATOR_DEADLINE_BUFFER_FACTOR);
    const deadlineDelayMs = Math.max(deadlineUntil - tCall, DECIMATOR_MIN_IDLE_MS);

    deadlineTimer = setTimeout(async () => {
      if (isDisposed || !deadlineArgs) return;

      const tTimer = Date.now();
      if (DEBUG_DECIMATOR)
        console.log(` -> decimate: DEADLINE, ${tTimer - holdUntil} past nominal sync, at ${tTimer - creationTime} ms`);

      // clear deadline state
      const argsToEmit = deadlineArgs;
      const contextToUse = deadlineContext;
      deadlineUntil = 0;
      deadlineTimer = null;
      deadlineArgs = null;
      deadlineContext = undefined;

      // a timer is a task of its own: no other update of this stream shares it, even one still counted in flight
      try {
        await runUpdate(tTimer, contextToUse, argsToEmit);
      } catch (error) {
        // Log error with full context, but can't propagate to caller
        console.error(`${debugErrorPrefix} Error in deadline-scheduled function:`, error);
        console.error(`${debugErrorPrefix} This error occurred in a timer callback and cannot be caught by the caller`);
        
        // Could potentially store error for later retrieval or emit event
        // but for now, logging is the best we can do in timer context
      }
    }, deadlineDelayMs);
    if (DEBUG_DECIMATOR)
      console.log(` -  decimate: skip_SCHED->, ${holdUntil - tCall} AHEAD, in ${deadlineDelayMs} ms`);

    return Promise.resolve();

  }) as T & { dispose?: () => void };

  /**
   * Ends this decimator, for good: the update that is waiting is dropped, and every later call does nothing.
   * It does not interrupt an update that has already started.
   *
   * Call before sending the final update, so that no decimated update follows it. Safe to call multiple times.
   */
  decimatedFn.dispose = () => {
    if (DEBUG_DECIMATOR && !isDisposed)
      console.log(deadlineTimer ? ` - !decimate: DISPOSED, deadline scheduled for ${deadlineUntil - Date.now()} ms` : ' - decimate: DISPOSED, no deadline scheduled');
    isDisposed = true;
    clearDeadline();
  };

  return decimatedFn;

}
