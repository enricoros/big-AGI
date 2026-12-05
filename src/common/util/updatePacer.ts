/**
 * The pacer of streaming updates: the generations drawn in the UI update through it, one at a time.
 *
 * An update is a store write and the React render it causes, in a microtask of the same task. What it costs is in that
 * render, and it grows with the reply. So the pace comes from the cost measured, not from a count of streams:
 *
 *   when                      what
 *   a particle arrives        it is applied to the reply at once (never paced), and its stream is queued for an update
 *   a stream is queued        once: if it is in the queue already it keeps its place, and its update will show the
 *                             latest state
 *   the thread is free        (no update running, the rest over) the first stream in the queue whose own interval has
 *                             passed (15/12 Hz at most) updates: one stream, in a task of the pacer's own, so it shows
 *                             the network chunk whole. That is a turn
 *   the turn's task ends      (its render done) the thread rests for as long as the turn took (8 ms to 1 s): updates
 *                             take half of the thread at most, whatever the replies cost and however many stream
 *
 * Three streams, 10 ms per column. A: a chunk every 20 ms, 2 ms per update. B: a chunk every 250 ms, 2 ms per update.
 * C: a chunk every 20 ms, 30 ms per update.
 *
 *   stream A   x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x---     x  a chunk arrives
 *   stream B   x------------------------x----------------------
 *   stream C   x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x---
 *   thread     ABCCC~~~ACCC~~~ACCC~~~ACCC~~~ABCCC~~~ACCC~~~ACCC     A  a turn of that stream    ~  rest
 *
 * C costs 30 ms, and 30 ms of rest follow it; A and B cost 2 ms and rest 8 ms. A and C update every 70 ms, each time
 * with all that arrived since; B updates when it has something to show.
 *
 * A turn starts from a particle, when a stream in the queue is due, or from the pacer's one timer, set for when the
 * next is due. Where timers are throttled, a hidden tab, the particles keep the streams updating.
 *
 * The pacer holds the rate of the updates down as their cost grows, so that rate no longer says that streaming got
 * heavy. It says so itself (behindTurnMs), for what can render lighter: RenderDecayZone.
 *
 * Direction: kb/modules/aix/AIX-TODO-streaming-updates.md
 */

import type { MaybePromise } from '~/common/types/useful.types';
import { runAfterThisTask } from '~/common/util/eventLoopUtils';
import { Is } from '~/common/util/pwaUtils';


// configuration
// the pace of a stream on its own: 15/12 updates per second works well for 60Hz displays (every 4/5 frames)
const PACER_STREAM_FPS = Is.Desktop ? 15 : 12; // fewer updates on mobile
// after a turn the thread rests for this much of what the turn took: 1 leaves streaming updates half of the thread
const PACER_REST_FACTOR = 1;
// ...and for this long at least: the layout and paint of an update come after its task, and are not in the cost measured
const PACER_REST_MIN_MS = 8;
// ...and at most: a turn the clock stretched (the computer slept, a debugger paused) is not what an update costs
const PACER_REST_MAX_MS = 1000;
// a turn is late when the pacer made it wait this long: its stream then gets less than about 4 updates per second
const PACER_LATE_MS = 250;
// the pacer is behind once every turn has come late for this long: one slow task of the page is not it
const PACER_BEHIND_AFTER_MS = 1000;
// enable console logging
const DEBUG_PACER = false;


/** A stream's update, paced. */
export interface PacedUpdate<TArgs extends unknown[]> {

  /** Queues this stream for an update: it runs at the stream's next turn, with the arguments of the latest call. */
  (...args: TArgs): void;

  /**
   * Ends this stream, for good: it leaves the queue, and every later call does nothing.
   * It does not interrupt an update that has already started.
   *
   * Call before sending the final update, so that no paced update follows it. Safe to call multiple times.
   */
  dispose: () => void;

}

export interface UpdatePacer {

  /**
   * @param debugErrorPrefix string to print if `update` throws: a turn has no caller to throw to
   * @param update the stream's update. It must apply its change, a store set, before its first await: a turn is timed
   *   through the task it runs in
   */
  pace<TArgs extends unknown[]>(debugErrorPrefix: string, update: (...args: TArgs) => MaybePromise<void>): PacedUpdate<TArgs>;

  /**
   * What a turn costs on average, in ms, while the streams are held back by what their updates cost; 0 otherwise.
   *
   * Held back, and for a second: every turn waits more than 250 ms past the moment its stream was queued and its own
   * pace allowed it (under about 4 updates per second for each stream), and half of that time or more went to turns
   * that cost the floor of the rest (8 ms) or more, and to their rests. Six streams are behind from about 26 ms per
   * update, sixteen from about 10 ms, forty or more from 8 ms. Not when the wait has another cause: many streams whose
   * updates cost less than the floor, timers that fire late in a hidden tab, one slow task of the page.
   *
   * The cost of a turn is what the event loop took to reach the next task: the update and its render, and in Safari
   * the layout and paint that follow. A consumer that can make its part lighter compares that part with this.
   */
  behindTurnMs(): number;

}


interface _PacedStream {
  run: (args: unknown[]) => void;
  notBefore: number; // this stream's own pace: when its next update may start
  queuedAt: number; // when it entered the queue
}

/** @param now the clock, in ms: monotonic, as a wall clock that steps back would hold every stream until it caught up */
export function createUpdatePacer(now: () => number = () => performance.now()): UpdatePacer { // exported for its test

  const streamIntervalMs = 1000 / PACER_STREAM_FPS;

  // state
  const queue = new Map<_PacedStream, unknown[]>(); // the streams with an update to run, in the order they were queued, each with the arguments of its latest call
  let inTurn = false; // an update ran, in a task that is not over yet
  let restUntil = 0; // no turn before this time
  let pumpQueued = false; // the next turn is on its way, in a task of its own
  let wakeTimer: ReturnType<typeof setTimeout> | null = null;
  let wakeAt = 0;
  let lateSince: number | null = null; // every turn since this time came late
  let lateBusyMs = 0; // ...and this much of that time went to the turns and to the rests their cost set
  let lateTurns = 0, lateCostMs = 0; // ...in this many turns, of this cost in all

  // The time, never earlier than what is known. A clock may move in steps (16.7 or 100 ms, where a browser resists
  // fingerprinting): a timer that fires says more than such a clock does. Without it every turn would wait for the
  // next step of the clock. On such a clock the cost of a turn reads short, by up to a step, and so does its rest.
  let tKnown = 0;
  const time = () => tKnown = Math.max(tKnown, now());

  const clearWake = () => {
    if (!wakeTimer) return;
    clearTimeout(wakeTimer);
    wakeTimer = null;
  };

  /**
   * Arranges the next turn: in the next task if a stream is due, by a timer otherwise. Every call of a stream comes
   * here, so a stream that is due is not left to a timer that fires late, or never.
   * Nothing is arranged while a turn is open: its end comes here. An engine may run a timer before the message that
   * ends the turn (Safari does), and that timer would start a turn inside another.
   */
  const schedule = () => {
    if (inTurn || pumpQueued || !queue.size) return;

    let dueAt = Infinity;
    for (const stream of queue.keys())
      if (stream.notBefore < dueAt) dueAt = stream.notBefore;
    dueAt = Math.max(dueAt, restUntil);

    const tNow = time();
    if (dueAt <= tNow) {
      clearWake();
      pumpQueued = true;
      runAfterThisTask(() => {
        pumpQueued = false;
        takeTurn();
      });
    } else if (!wakeTimer || wakeAt !== dueAt) {
      clearWake();
      wakeAt = dueAt;
      wakeTimer = setTimeout(() => {
        wakeTimer = null;
        tKnown = Math.max(tKnown, dueAt); // the timer was set for that time
        takeTurn(); // a timer is a task of its own
      }, Math.ceil(dueAt - tNow));
    }
  };

  /** One turn: the update of the stream that is due and has waited the longest, in this task. */
  const takeTurn = () => {
    if (inTurn) return; // never a turn inside another: its end arranges the next

    const tStart = time();
    let next: [_PacedStream, unknown[]] | undefined;
    if (tStart >= restUntil)
      for (const entry of queue)
        if (entry[0].notBefore <= tStart) {
          next = entry;
          break;
        }
    if (!next) return schedule(); // none is due: the stream that was has been disposed, or the timer was early

    const [stream, args] = next;
    queue.delete(stream);
    const lateMs = tStart - Math.max(stream.queuedAt, stream.notBefore); // the wait the pacer added: from when the stream was queued and its own pace allowed it
    stream.notBefore = tStart + streamIntervalMs;

    // the turn lasts until the event loop reaches a later task: the render of this update is in between
    inTurn = true;
    runAfterThisTask(() => {
      inTurn = false;
      const tOver = time();
      const costMs = tOver - tStart;
      const costRestMs = costMs * PACER_REST_FACTOR;
      const restMs = Math.min(PACER_REST_MAX_MS, Math.max(PACER_REST_MIN_MS, costRestMs));
      restUntil = tOver + restMs;

      // late: the pacer made this turn wait. behindTurnMs() reads where that time went: to turns whose cost set their own
      // rest, or to the floor of the rest (thirty streams wait a round of floors, however little their updates cost, and
      // a lighter update would not shorten it)
      if (lateMs > PACER_LATE_MS) {
        lateSince ??= tStart;
        lateTurns++;
        lateCostMs += costMs;
        if (costRestMs >= PACER_REST_MIN_MS) lateBusyMs += costMs + Math.min(costRestMs, restMs);
      } else {
        lateSince = null;
        lateBusyMs = lateTurns = lateCostMs = 0;
      }

      if (DEBUG_PACER)
        console.log(` - pacer: turn of ${Math.round(costMs)} ms, ${Math.round(lateMs)} ms late, rest ${Math.round(restMs)} ms, ${queue.size} queued${lateSince !== null ? `, late for ${Math.round(tOver - lateSince)} ms, ${Math.round(lateBusyMs)} ms of it busy` : ''}`);
      schedule();
    });

    stream.run(args);
  };

  return {
    behindTurnMs: () => {
      if (lateSince === null) return 0;
      const lateForMs = time() - lateSince;
      return lateForMs >= PACER_BEHIND_AFTER_MS && lateBusyMs * 2 >= lateForMs ? lateCostMs / lateTurns : 0;
    },

    pace: <TArgs extends unknown[]>(debugErrorPrefix: string, update: (...args: TArgs) => MaybePromise<void>): PacedUpdate<TArgs> => {

      let isDisposed = false;

      const reportError = (error: unknown) => console.error(`${debugErrorPrefix} Error in a paced update:`, error);

      const stream: _PacedStream = {
        run: (args) => {
          try {
            const result = update(...args as TArgs);
            if (result) result.catch(reportError);
          } catch (error) {
            reportError(error);
          }
        },
        notBefore: 0,
        queuedAt: 0,
      };

      const pacedUpdate = (...args: TArgs): void => {
        if (isDisposed) return;
        if (!queue.has(stream)) stream.queuedAt = time();
        queue.set(stream, args); // a stream in the queue already keeps its place
        schedule();
      };

      pacedUpdate.dispose = () => {
        isDisposed = true;
        queue.delete(stream);
        if (!queue.size) {
          clearWake();
          if (!inTurn) lateSince = null; // no turn will come to say so
        }
      };

      return pacedUpdate;
    },
  };
}


/** The app's pacer: one, as its streams share one thread. */
export const streamingUpdatePacer: UpdatePacer = createUpdatePacer();
