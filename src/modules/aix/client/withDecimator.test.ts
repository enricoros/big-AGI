/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/modules/aix/client/withDecimator.test.ts`
// The decimator against the event loop: the real code on a mocked clock, with real tasks.
//
// Why: what a decimated update costs is not in the function it wraps. In the app that function sets a store, React renders
// in a microtask of the same task, and ContentReassembler goes on with the next particle of the network chunk right after,
// still in that task. So these tests put a "render" of a given length in that microtask, and call the decimator the way the
// reassembler does: particles awaited one after the other inside a task, and tasks one after the other.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { withDecimator } from './withDecimator';


// what the decimator promises one view on desktop: its pace, and the idle space after an update
const INTERVAL = 1000 / 15;
const MIN_IDLE = 20;

/** The event loop turns: the microtasks of the current task run (the render), then the tasks it queued */
const nextTask = () => new Promise<void>(resolve => setImmediate(resolve));

/** What a stream draws on: `show` is the function to decimate (async, as the app's), and its render holds the main thread for `renderMs` */
function view(renderMs: number) {
  const shown: { at: number, value: number }[] = [];
  const show = async (value: number): Promise<void> => {
    shown.push({ at: Date.now(), value });
    queueMicrotask(() => mock.timers.setTime(Date.now() + renderMs));
  };
  return { shown, show };
}

/**
 * `ms` of particles, one per millisecond, each in a task of its own. Returns the last value sent.
 * `timers: false` is a hidden tab at its worst: the clock moves and no timer fires.
 */
async function particles(ms: number, show: (value: number) => unknown, timers = true): Promise<number> {
  const tEnd = Date.now() + ms;
  let value = 0;
  while (Date.now() < tEnd) {
    show(++value);
    await nextTask();
    if (timers) mock.timers.tick(1);
    else mock.timers.setTime(Date.now() + 1);
    await nextTask();
  }
  return value;
}

/** The idle space before each update but the first two, which run at once: from the end of the previous render */
function idleSpaces(shown: { at: number }[], renderMs: number): number[] {
  return shown.slice(2).map((update, i) => update.at - (shown[i + 1].at + renderMs));
}


describe('withDecimator', () => {

  beforeEach(() => mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 }));
  afterEach(async () => {
    await nextTask(); // the updates still in flight are over before the clock goes
    mock.timers.reset();
  });

  it('keeps the interval pace while updates are cheap', async () => {
    const RENDER = 2;
    const v = view(RENDER);
    const show = withDecimator(1, 'test', v.show);
    await particles(1000, show);
    show.dispose?.();

    // 15 per second, fewer by the renders
    assert.ok(v.shown.length >= 12 && v.shown.length <= 17, `${v.shown.length} updates in 1 s`);
    for (const idle of idleSpaces(v.shown, RENDER))
      assert.ok(idle + RENDER >= INTERVAL - 1, `an update came ${idle + RENDER} ms after the previous one`);
  });

  it('renders a network chunk once, however many particles it carries and however slow the render', async () => {
    const RENDER = 100, CHUNK = 60; // a render slower than the interval: the hold has expired when the next particle is processed
    const v = view(RENDER);
    const show = withDecimator(1, 'test', v.show);

    // the reassembler's loop over a chunk: awaits only, so the task does not end
    for (let value = 1; value <= CHUNK; value++)
      await show(value);
    assert.ok(v.shown.length <= 2, `${v.shown.length} renders in one task`); // the first call, and the free pass

    // the rest of the chunk is one update, with its last particle
    await nextTask();
    mock.timers.tick(RENDER);
    await nextTask();
    assert.equal(v.shown.length, 3);
    assert.equal(v.shown.at(-1)?.value, CHUNK);
    show.dispose?.();
  });

  it('counts the idle space from the end of a slow render, and still shows the last particle', async () => {
    const RENDER = 200; // three intervals
    const v = view(RENDER);
    const show = withDecimator(1, 'test', v.show);
    const last = await particles(3000, show);

    for (const idle of idleSpaces(v.shown, RENDER))
      assert.ok(idle >= MIN_IDLE, `an update started ${idle} ms after the previous render ended`);
    assert.ok(v.shown.length >= 10, `${v.shown.length} updates in 3 s: the stream starves`);

    // not left behind: once the stream goes quiet, its last particle shows
    mock.timers.tick(RENDER);
    await nextTask();
    assert.equal(v.shown.at(-1)?.value, last);
    show.dispose?.();
  });

  it('keeps updating where timers do not fire, by its particles alone', async () => {
    const RENDER = 100;
    const v = view(RENDER);
    const show = withDecimator(1, 'test', v.show);
    await particles(2000, show, false);
    show.dispose?.();

    // an update is over by a message, not a timer: the stream is not held behind one that never fires
    assert.ok(v.shown.length >= 10, `${v.shown.length} updates in 2 s: the stream starves`);
    for (const idle of idleSpaces(v.shown, RENDER))
      assert.ok(idle >= MIN_IDLE, `an update started ${idle} ms after the previous render ended`);
  });

  it('keeps an update that throws decimated', async (t) => {
    t.mock.method(console, 'error', () => undefined); // the updates run by the deadline log their failure
    let calls = 0;
    const show = withDecimator(1, 'test', (_value: number): void => {
      calls++;
      throw new Error('update failed');
    });

    // as the reassembler does: a failing update is caught, and the generation goes on
    await particles(1000, value => {
      try {
        void show(value);
      } catch {
        // the hold was set before the call
      }
    });
    show.dispose?.();

    assert.ok(calls <= 17, `${calls} failing updates in 1 s`);
  });

  it('returns the update it runs, so that its caller can wait for it', async () => {
    let settle: () => void = () => undefined;
    const show = withDecimator(1, 'test', (_value: number) => new Promise<void>(resolve => { settle = resolve; }));

    let callerWentOn = false;
    const call = Promise.resolve(show(1)).then(() => { callerWentOn = true; });
    await nextTask();
    assert.equal(callerWentOn, false, 'the caller went on before the update settled');

    settle();
    await call;
    assert.equal(callerWentOn, true);
    show.dispose?.();
  });

  it('runs nothing after dispose()', async () => {
    const v = view(100);
    const show = withDecimator(1, 'test', v.show);
    await particles(150, show); // leaves an update waiting
    const count = v.shown.length;
    show.dispose?.();
    mock.timers.tick(5000);
    await nextTask();
    assert.equal(v.shown.length, count);
  });

});
