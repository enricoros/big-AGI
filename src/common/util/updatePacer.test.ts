/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/common/util/updatePacer.test.ts`
// The pacer against the event loop: the real code on a mocked clock, with real tasks.
//
// Why: what a paced update costs is not in the function the pacer calls. In the app that function sets a store, and React
// renders in a microtask of the same task. So these tests put a "render" of a given length in that microtask, and call the
// pacer the way the reassembler does: particles one after the other inside a task, and tasks one after the other.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { createUpdatePacer, type PacedUpdate } from './updatePacer';


// what the pacer promises on desktop: the pace of a stream on its own
const FPS = 20;
const INTERVAL = 1000 / FPS;

/** The pacer on the clock these tests move */
const pacerOnMockedClock = () => createUpdatePacer(() => Date.now());

/** The event loop turns: the microtasks of the current task run (the render), then the tasks it queued */
const nextTask = () => new Promise<void>(resolve => setImmediate(resolve));

type Shown = { view: string, at: number, value: number };

/** What a stream draws on: `show` is the update to pace, and its render holds the main thread for `renderMs` */
function view(name: string, renderMs: number, shown: Shown[] = []) {
  const show = (value: number): void => {
    shown.push({ view: name, at: Date.now(), value });
    queueMicrotask(() => mock.timers.setTime(Date.now() + renderMs));
  };
  return { shown, show };
}

/**
 * `ms` of particles, one per millisecond for each stream, each millisecond in a task of its own. Returns the last value sent.
 * `timers: false` is a hidden tab at its worst: the clock moves and no timer fires.
 */
async function particles(ms: number, shows: ((value: number) => void)[], timers = true): Promise<number> {
  const tEnd = Date.now() + ms;
  let value = 0;
  while (Date.now() < tEnd) {
    ++value;
    for (const show of shows) show(value);
    await nextTask();
    if (timers) mock.timers.tick(1);
    else mock.timers.setTime(Date.now() + 1);
    await nextTask();
  }
  return value;
}

/** The stream goes quiet: the clock moves on, and what was waiting runs */
async function quiet(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 10) {
    mock.timers.tick(10);
    await nextTask();
    await nextTask();
  }
}

/** The rest before each update but the first: from the end of the previous render, whatever stream it was of */
function rests(shown: Shown[], renderMs: (view: string) => number): number[] {
  return shown.slice(1).map((update, i) => update.at - (shown[i].at + renderMs(shown[i].view)));
}


describe('updatePacer', () => {

  beforeEach(() => mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 }));
  afterEach(async () => {
    await nextTask(); // the turn still open is over before the clock goes
    mock.timers.reset();
  });

  it('keeps a stream at its own pace while its updates are cheap', async () => {
    const RENDER = 2;
    const v = view('a', RENDER);
    const show = pacerOnMockedClock().pace('test', v.show);
    await particles(1000, [show]);
    show.dispose();

    // the pace, fewer by the renders
    assert.ok(v.shown.length >= FPS - 3 && v.shown.length <= FPS + 1, `${v.shown.length} updates in 1 s`);
    for (let i = 1; i < v.shown.length; i++)
      assert.ok(v.shown[i].at - v.shown[i - 1].at >= INTERVAL - 1, `an update came ${v.shown[i].at - v.shown[i - 1].at} ms after the previous one`);
  });

  it('shows a network chunk once and whole, in a task after it', async () => {
    const CHUNK = 60;
    const v = view('a', 100);
    const show = pacerOnMockedClock().pace('test', v.show);

    // the reassembler's loop over a chunk: awaits only, so the task does not end
    for (let value = 1; value <= CHUNK; value++)
      await show(value);
    assert.equal(v.shown.length, 0, 'an update ran in the task of the chunk: it shows the chunk in part');

    await nextTask();
    await nextTask();
    assert.deepEqual(v.shown.map(s => s.value), [CHUNK]);
    show.dispose();
  });

  it('gives the streams turns: one update per task, each followed by a rest as long as it took', async () => {
    const RENDER: Record<string, number> = { a: 40, b: 120, c: 40 };
    const shown: Shown[] = [];
    const pacer = pacerOnMockedClock();
    const shows = ['a', 'b', 'c'].map(name => pacer.pace('test', view(name, RENDER[name], shown).show));
    await particles(3000, shows);
    shows.forEach(show => show.dispose());

    // in the order they were queued, whatever each costs
    assert.equal(shown.slice(0, 9).map(s => s.view).join(''), 'abcabcabc');
    // two updates in one task would have no rest between them
    const restOf = rests(shown, name => RENDER[name]);
    restOf.forEach((rest, i) =>
      assert.ok(rest >= RENDER[shown[i].view], `the update after one of ${shown[i].view} (${RENDER[shown[i].view]} ms) started ${rest} ms after its render ended`));
    // half of the thread goes to the updates, not less: 3 s hold 7 rounds of 400 ms
    assert.ok(shown.length >= 18, `${shown.length} updates in 3 s: the streams starve`);
  });

  it('gives the turn to the stream queued first, not to the one that was due first', async () => {
    const shown: Shown[] = [];
    const pacer = pacerOnMockedClock();
    const early = pacer.pace('test', view('early', 2, shown).show);
    const late = pacer.pace('test', view('late', 2, shown).show);

    // early updates first: its interval ends first
    early(1);
    await quiet(20);
    late(1);
    await quiet(20);
    assert.equal(shown.map(s => s.view).join(' '), 'early late');

    // both intervals over; late is queued first
    await quiet(100);
    late(2);
    early(2);
    await quiet(100);
    assert.equal(shown.map(s => s.view).join(' '), 'early late late early');
    early.dispose();
    late.dispose();
  });

  it('sets its timer earlier when a stream that is due sooner is queued', async () => {
    const shown: Shown[] = [];
    const pacer = pacerOnMockedClock();
    const first = pacer.pace('test', view('first', 2, shown).show);
    const second = pacer.pace('test', view('second', 2, shown).show);
    const t0 = Date.now();
    first(1); // its next update: an interval from t0
    await quiet(Math.round(0.6 * INTERVAL));
    second(1); // its next update: 1.6 intervals from t0
    await quiet(Math.round(0.15 * INTERVAL));
    assert.equal(shown.map(s => s.view).join(' '), 'first second');

    // the one that is due later is queued first: the timer is set for it. Then the other is queued
    second(2);
    await nextTask();
    first(2);
    await quiet(Math.round(0.9 * INTERVAL));
    const again = shown.find(s => s.view === 'first' && s.value === 2);
    assert.ok(again && again.at - t0 < 1.35 * INTERVAL, `the second update of the first stream came ${again ? again.at - t0 : 'never, in'} ms after its first`);
    first.dispose();
    second.dispose();
  });

  it('wakes for the streams that wait when the one its timer was set for is disposed', async () => {
    const shown: Shown[] = [];
    const pacer = pacerOnMockedClock();
    const gone = pacer.pace('test', view('gone', 2, shown).show);
    const stays = pacer.pace('test', view('stays', 2, shown).show);
    gone(1);
    await quiet(20);
    stays(1);
    await quiet(20);
    assert.equal(shown.length, 2);

    // both wait inside their intervals: the timer is set for the first one's
    gone(2);
    stays(2);
    gone.dispose();

    // no particle pulls: the timer alone must come back for the other
    await quiet(200);
    assert.deepEqual(shown.at(-1), { view: 'stays', at: shown.at(-1)!.at, value: 2 });
  });

  it('takes one turn, not two, when a late timer and a particle both find a stream due', async () => {
    const RENDER = 50;
    const shown: Shown[] = [];
    const pacer = pacerOnMockedClock();
    const a = pacer.pace('test', view('a', RENDER, shown).show);
    const b = pacer.pace('test', view('b', RENDER, shown).show);
    a(1);
    await nextTask();
    await nextTask();
    assert.equal(shown.length, 1);

    // both wait for the rest after a: a timer is set. It is late: the clock passes it, and a particle finds b due
    a(2);
    b(1);
    mock.timers.setTime(Date.now() + 200);
    b(2);
    mock.timers.tick(0); // the timer's task comes before the one the particle queued
    await quiet(400);

    for (const rest of rests(shown, () => RENDER))
      assert.ok(rest >= RENDER, `an update started ${rest} ms after the previous render ended`);
    a.dispose();
    b.dispose();
  });

  it('starts no turn while another is open, also when a timer comes before the end of its task', async () => {
    const shown: Shown[] = [];
    const pacer = pacerOnMockedClock();
    const b = pacer.pace('test', view('b', 10, shown).show);
    let shownInsideA = -1;
    const a = pacer.pace('test', (_value: number): void => {
      b(2); // another stream is queued while this update runs: its own pace holds it for the rest of an interval,
      mock.timers.tick(200); // and the engine runs the timers before the message that ends this turn
      shownInsideA = shown.length;
    });

    b(1);
    await nextTask();
    await nextTask();
    mock.timers.tick(30); // past the rest after b, inside its interval
    await nextTask();
    assert.equal(shown.length, 1);

    a(1);
    await nextTask();
    await nextTask();
    assert.equal(shownInsideA, 1, 'an update of b ran inside the update of a');

    // b's second update comes after the turn of a is over, and after its rest
    await quiet(300);
    assert.deepEqual(shown.map(s => s.value), [1, 2]);
    a.dispose();
    b.dispose();
  });

  it('rests a second at most, after a turn the clock stretched', async () => {
    const SLEPT = 3_600_000; // the computer slept for an hour with an update on screen
    const v = view('a', SLEPT);
    const show = pacerOnMockedClock().pace('test', v.show);
    show(1);
    await nextTask();
    await nextTask();
    assert.equal(v.shown.length, 1);

    await particles(1500, [show]);
    show.dispose();
    assert.ok(v.shown.length >= 2, 'the stream is held for as long as the computer slept');
    assert.ok(v.shown[1].at - (v.shown[0].at + SLEPT) >= 1000, 'no rest after the turn');
  });

  it('says it is behind once the cost of the updates has held its streams back for a second', async () => {
    // six streams of 30 ms: a round takes 360 ms, so from the second round on each turn waits 310 ms
    const pacer = pacerOnMockedClock();
    const shows = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => pacer.pace('test', view(name, 30).show));
    await particles(1200, shows);
    assert.equal(pacer.behindTurnMs() > 0, false, 'behind before its turns were late for a second');
    await particles(400, shows);
    assert.equal(pacer.behindTurnMs(), 30, 'the cost of a turn, while behind');

    // the streams end: nothing is held back any more
    shows.forEach(show => show.dispose());
    await quiet(100);
    assert.equal(pacer.behindTurnMs() > 0, false, 'still behind with no stream left');

    // a stream of 2 ms among six of 30 ms: its cheap turns are late like the others, and do not clear the rest
    const mixed = pacerOnMockedClock();
    const mixedShows = [30, 30, 30, 2, 30, 30, 30].map((renderMs, i) => mixed.pace('test', view(String(i), renderMs).show));
    await particles(2500, mixedShows);
    assert.equal(mixed.behindTurnMs() > 0, true, 'not behind with one cheap stream among the heavy ones');
    mixedShows.forEach(show => show.dispose());

    // sixteen streams of 12 ms: a round of 384 ms that their cost makes, not the floor
    const many = pacerOnMockedClock();
    const manyShows = Array.from({ length: 16 }, (_, i) => many.pace('test', view(String(i), 12).show));
    await particles(2500, manyShows);
    assert.equal(many.behindTurnMs() > 0, true, 'not behind with sixteen streams of 12 ms per update');
    manyShows.forEach(show => show.dispose());

    // one stream alone, 400 ms per update: it waits out a rest of 400 ms before each turn, with nobody else in the queue
    const lone = pacerOnMockedClock();
    const loneShow = lone.pace('test', view('a', 400).show);
    await particles(4000, [loneShow]);
    assert.equal(lone.behindTurnMs() > 0, true, 'not behind with one stream of 400 ms per update');
    loneShow.dispose();

    // streams of 40 ms that start one after the other, five a second: a first turn waits like any other, and clears nothing
    const staggered = pacerOnMockedClock();
    const staggeredShows: PacedUpdate<[number]>[] = [];
    let behindWhileStarting = false;
    for (let started = 0; started < 30; started++) {
      staggeredShows.push(staggered.pace('test', view(String(started), 40).show));
      await particles(200, staggeredShows);
      behindWhileStarting ||= staggered.behindTurnMs() > 0;
    }
    assert.equal(behindWhileStarting, true, 'not behind while streams kept starting');
    staggeredShows.forEach(show => show.dispose());
  });

  it('is not behind when its streams wait for another reason than the cost of their updates', async () => {
    // two streams of 10 ms keep their own pace; one task of 800 ms in the middle holds both, once
    const spiked = pacerOnMockedClock();
    const spikedShows = ['a', 'b'].map(name => spiked.pace('test', view(name, 10).show));
    await particles(500, spikedShows);
    mock.timers.setTime(Date.now() + 800);
    await particles(1500, spikedShows);
    assert.equal(spiked.behindTurnMs() > 0, false, 'behind after one slow task');
    spikedShows.forEach(show => show.dispose());

    // one stream alone, 140 ms per update: it waits out 140 ms before each turn, and still updates 3.5 times a second
    const lone = pacerOnMockedClock();
    const loneShow = lone.pace('test', view('a', 140).show);
    await particles(2500, [loneShow]);
    assert.equal(lone.behindTurnMs() > 0, false, 'behind with one stream of 140 ms per update');
    loneShow.dispose();

    // six streams of 15 ms: a round takes 180 ms, each still updates 5 times a second
    const six = pacerOnMockedClock();
    const sixShows = Array.from({ length: 6 }, (_, i) => six.pace('test', view(String(i), 15).show));
    await particles(2500, sixShows);
    assert.equal(six.behindTurnMs() > 0, false, 'behind with streams that update 5 times a second');
    sixShows.forEach(show => show.dispose());

    // two streams of 20 ms: a round takes 80 ms, each updates 12 times a second, more than half its pace
    const pair = pacerOnMockedClock();
    const pairShows = ['a', 'b'].map(name => pair.pace('test', view(name, 20).show));
    await particles(2500, pairShows);
    assert.equal(pair.behindTurnMs() > 0, false, 'behind with streams that keep more than half their pace');
    pairShows.forEach(show => show.dispose());

    // thirty streams of 5 ms wait a round of 390 ms each, behind the floor of the rest: lighter updates would not shorten it much
    const cheap = pacerOnMockedClock();
    const cheapShows = Array.from({ length: 30 }, (_, i) => cheap.pace('test', view(String(i), 5).show));
    await particles(2500, cheapShows);
    assert.equal(cheap.behindTurnMs() > 0, false, 'behind with updates that cost less than the floor of the rest');
    cheapShows.forEach(show => show.dispose());

    // a stream with something to show three times a second, 100 ms each: its turns come as soon as it is queued
    const sparse = pacerOnMockedClock();
    const sparseShow = sparse.pace('test', view('a', 100).show);
    for (let t = 0; t < 3000; t++) {
      if (t % 330 === 0) sparseShow(t);
      await nextTask();
      mock.timers.tick(1);
    }
    assert.equal(sparse.behindTurnMs() > 0, false, 'behind with one stream that has little to show');
    sparseShow.dispose();

    // a hidden tab: four streams with a chunk every 300 ms and updates of 30 ms, and timers that fire once a second
    const hidden = pacerOnMockedClock();
    const hiddenShows = ['a', 'b', 'c', 'd'].map(name => hidden.pace('test', view(name, 30).show));
    let behindWhileHidden = false;
    for (let t = 0; t < 6000; t++) {
      if (t % 300 === 0) hiddenShows.forEach(show => show(t));
      await nextTask();
      mock.timers.setTime(Date.now() + 1);
      if (t % 1000 === 999) mock.timers.tick(0);
      await nextTask();
      behindWhileHidden ||= hidden.behindTurnMs() > 0;
    }
    assert.equal(behindWhileHidden, false, 'behind in a hidden tab, by its timers');
    hiddenShows.forEach(show => show.dispose());
  });

  it('keeps its pace on a clock that moves in steps of 100 ms', async () => {
    // a browser that resists fingerprinting rounds every clock: a turn must not wait for the next step
    const shown: Shown[] = [];
    const pacer = createUpdatePacer(() => Math.floor(Date.now() / 100) * 100);
    const shows = Array.from({ length: 12 }, (_, i) => pacer.pace('test', view(String(i), 1, shown).show));
    await particles(2000, shows);
    shows.forEach(show => show.dispose());
    assert.ok(shown.length >= 120, `${shown.length} updates of 12 streams in 2 s`);
  });

  it('shows the last particle of a stream that went quiet while it waited', async () => {
    const RENDER = 200;
    const v = view('a', RENDER);
    const show = pacerOnMockedClock().pace('test', v.show);
    const last = await particles(1000, [show]);
    await quiet(2 * RENDER);
    assert.equal(v.shown.at(-1)?.value, last);
    show.dispose();
  });

  it('keeps updating where timers do not fire, by the particles alone', async () => {
    const RENDER = 100;
    const v = view('a', RENDER);
    const show = pacerOnMockedClock().pace('test', v.show);
    await particles(2000, [show], false);
    show.dispose();

    // a turn is over by a message and the next is pulled by a particle: the stream is not held behind a timer that never fires
    assert.ok(v.shown.length >= 8, `${v.shown.length} updates in 2 s: the stream starves`);
    for (const rest of rests(v.shown, () => RENDER))
      assert.ok(rest >= RENDER, `an update started ${rest} ms after the previous render ended`);
  });

  it('gives an update that fails its turn and no more, and the other streams theirs', async (t) => {
    const errors = t.mock.method(console, 'error', () => undefined);
    const pacer = pacerOnMockedClock();
    let thrown = 0, rejected = 0;
    const throws = pacer.pace('test', (_value: number): void => {
      thrown++;
      throw new Error('update failed');
    });
    const rejects = pacer.pace('test', async (_value: number): Promise<void> => {
      rejected++;
      throw new Error('update failed');
    });
    const v = view('ok', 2);
    const works = pacer.pace('test', v.show);
    await particles(1000, [throws, rejects, works]);
    [throws, rejects, works].forEach(show => show.dispose());

    assert.ok(thrown >= FPS - 5 && thrown <= FPS + 1, `${thrown} throwing updates in 1 s`);
    assert.ok(rejected >= FPS - 5 && rejected <= FPS + 1, `${rejected} rejecting updates in 1 s`);
    assert.ok(v.shown.length >= 10, `${v.shown.length} updates of the stream that works`);
    assert.equal(errors.mock.callCount(), thrown + rejected); // reported, none left unhandled

    // one call, one update: a failed update is not run again
    let once = 0;
    const failsOnce = pacer.pace('test', (): void => {
      once++;
      throw new Error('update failed');
    });
    failsOnce();
    await quiet(500);
    assert.equal(once, 1);
    failsOnce.dispose();
  });

  it('runs nothing of a stream after its dispose(), and the others go on', async () => {
    const shown: Shown[] = [];
    const pacer = pacerOnMockedClock();
    const gone = pacer.pace('test', view('gone', 100, shown).show);
    const stays = pacer.pace('test', view('stays', 100, shown).show);
    await particles(150, [gone, stays]); // leaves an update of each waiting, or on its way
    gone.dispose();
    const count = shown.filter(s => s.view === 'gone').length;

    await particles(1000, [gone, stays]);
    stays.dispose();
    assert.equal(shown.filter(s => s.view === 'gone').length, count);
    assert.ok(shown.filter(s => s.view === 'stays').length >= 4);
  });

});
