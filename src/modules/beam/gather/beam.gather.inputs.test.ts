/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/modules/beam/gather/beam.gather.inputs.test.ts`
// What a queued merge takes: random boards on the real Beam store.
//
// Why: a merge that waits captures nothing when it is requested. Its inputs are decided when the last Beam ends, by how each
// reply ended and by the skip settings of that moment, while Beams are added, retried, removed or stopped and the settings
// change. The rule is written here on its own (the table posted on #1335), and a failed run prints its seed and its events.

import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import '../../../common/stores/llms/store-llms'; // first: it and its domains slice import each other
import { createAixIssueContentFragment, createPlaceholderVoidFragment, createTextContentFragment, type DMessageFragment } from '../../../common/stores/chat/chat.fragments';
import { createDMessageTextContent, type DMessageGenerator } from '../../../common/stores/chat/chat.message';
import { messageTerminalOutcome } from '../../../common/stores/chat/chat.message.outcome';

import { aixIssue } from '../../aix/shared/aix.issues';

import { createBeamVanillaStore } from '../store-beam_vanilla';
import { useModuleBeamStore } from '../store-module-beam';


// expected here: no localStorage for the settings, and no such model for the merges
mock.method(console, 'warn', () => {});
mock.method(console, 'error', () => {});


// --- the rule ---

type Skip = { errored: boolean, outOfTokens: boolean };
type Ending = { fragments: () => DMessageFragment[], stop?: DMessageGenerator['tokenStopReason'], merged: (skip: Skip) => boolean };

const text = (words: string) => createTextContentFragment(words);
const failure = () => createAixIssueContentFragment(aixIssue('service-error', 'failed', { text: 'Your input exceeds the context window of this model.' }));
const lateNotice = () => createAixIssueContentFragment(aixIssue('service-error', 'notice', { text: 'The connection dropped.' }));
const searching = () => createPlaceholderVoidFragment('Searching the web');

/** How a reply can end, and when a merge takes it */
const ENDINGS = {
  complete: { fragments: () => [text('The answer')], merged: () => true },
  completeWithLateError: { fragments: () => [text('The answer'), lateNotice()], merged: () => true },
  stoppedAfterText: { fragments: () => [text('Half an ans')], stop: 'client-abort', merged: () => true },
  erroredAfterText: { fragments: () => [text('Half an ans'), failure()], stop: 'issue', merged: skip => !skip.errored },
  outOfTokens: { fragments: () => [text('Half an ans')], stop: 'out-of-tokens', merged: skip => !skip.outOfTokens },
  errorOnly: { fragments: () => [failure()], stop: 'issue', merged: () => false },
  stoppedAtOnce: { fragments: () => [], stop: 'client-abort', merged: () => false },
  searchStepsOnly: { fragments: () => [searching()], merged: () => false },
  blank: { fragments: () => [text('  ')], merged: () => false },
} satisfies Record<string, Ending>;

const ENDING_NAMES = Object.keys(ENDINGS) as (keyof typeof ENDINGS)[];


// --- the board ---

/** A Beam with `count` Beams running. The merge model does not exist, so a merge that starts records its inputs and fails before any request. */
function createBoard(count: number) {
  const store = createBeamVanillaStore();
  store.setState({ inputHistory: [createDMessageTextContent('user', 'A question')], currentGatherLlmId: 'no-such-model' });
  const endings = new Map<string, Ending>(); // of the Beams that ended

  const run = (rayId: string) => {
    endings.delete(rayId);
    store.getState()._rayUpdate(rayId, ray => ({ status: 'running', message: { ...ray.message, fragments: [searching()] } }));
    store.getState()._syncRaysStateToScatter();
  };

  const add = () => {
    store.getState().setRayCount(store.getState().rays.length + 1);
    run(store.getState().rays.at(-1)!.rayId);
  };

  const end = (rayId: string, ending: Ending) => {
    endings.set(rayId, ending);
    store.getState()._rayUpdate(rayId, (ray) => {
      const message = { ...ray.message, fragments: ending.fragments(), generator: { mgt: 'named' as const, name: 'test', tokenStopReason: ending.stop } };
      return { status: messageTerminalOutcome(message), message };
    });
    store.getState()._syncRaysStateToScatter();
  };

  for (let i = 0; i < count; i++) add();
  return {
    store, run, add, end,
    raysBy: (running: boolean) => store.getState().rays.filter(ray => (ray.status === 'running') === running),
    /** By the rule: how many of the replies that ended are merged */
    mergeable: (skip: Skip) => store.getState().rays.filter(ray => endings.get(ray.rayId)?.merged(skip)).length,
  };
}

const setSkip = (skip: Skip) => useModuleBeamStore.setState({ gatherSkipErrored: skip.errored, gatherSkipOutOfTokens: skip.outOfTokens });

/** The next user action or stream update comes in a task of its own, after the merges that this one released have started */
const nextTask = () => new Promise<void>(resolve => setImmediate(resolve));

/** Repeatable: the same seed gives the same run */
function createRandom(seed: number) {
  const next = () => {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (probability: number) => next() < probability,
    upTo: (max: number) => 1 + Math.floor(next() * max),
    pick: <T>(from: readonly T[]) => from[Math.floor(next() * from.length)],
  };
}


describe('queued merges', () => {

  it('take the replies and the settings of the moment the last Beam ends', async () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { chance, pick, upTo } = createRandom(seed);
      const events: string[] = [];
      const randomSkip = (): Skip => ({ errored: chance(0.5), outOfTokens: chance(0.5) });

      const { store, run, add, end, raysBy, mergeable } = createBoard(1 + upTo(5));
      let skip = randomSkip();
      const changeSkip = () => setSkip(skip = randomSkip());
      changeSkip();

      const merges = upTo(3);
      for (let i = 0; i < merges; i++) store.getState().createFusion();
      const mergedNow = new Map<string, number>(); // the merges that did not wait: how many replies were there to take
      let stoppedAll = false;

      while (raysBy(true).length) {
        const [running, ended] = [raysBy(true), raysBy(false)];
        const waiting = store.getState().fusions.filter(fusion => fusion.inputsWait);
        assert.equal(waiting.length, merges - mergedNow.size, `seed ${seed}: no merge starts while a Beam is running: ${events}`);

        const event = pick(['end', 'end', 'end', 'end', 'skip', 'add', 'retry', 'remove', 'merge now', 'stop all']);
        if (event === 'add') add();
        else if (event === 'retry' && ended.length) run(pick(ended).rayId);
        else if (event === 'remove' && running.length > 1) store.getState().removeRay(pick(running).rayId);
        else if (event === 'skip') changeSkip();
        else if (event === 'merge now' && waiting.length && chance(0.3)) {
          const fusion = pick(waiting);
          mergedNow.set(fusion.fusionId, mergeable(skip));
          fusion.inputsWait!.mergeNow();
        } else if (event === 'stop all' && chance(0.1)) {
          stoppedAll = true;
          store.getState().stopScatteringAll();
        } else {
          if (running.length === 1 && chance(0.5)) changeSkip(); // right before the last one ends
          const ending = pick(ENDING_NAMES);
          end(pick(running).rayId, ENDINGS[ending]);
          events.push(ending);
          continue;
        }
        events.push(event);
        await nextTask();
      }
      await nextTask();

      for (const fusion of store.getState().fusions) {
        const expected: number | undefined = mergedNow.get(fusion.fusionId) ?? (stoppedAll ? undefined : mergeable(skip));
        const context: string = `seed ${seed}, ${expected ?? 'none'} expected, settings ${JSON.stringify(skip)}: ${events}`;
        assert.equal(fusion.inputsWait, undefined, `no merge is left waiting: ${context}`);
        if (expected === undefined) assert.equal(fusion.stage, 'idle', `Stop on all Beams starts no merge: ${context}`);
        else if (expected < 2) assert.equal(fusion.errorText, 'Needs two responses at least', context);
        else assert.equal(fusion.fusedInputsCount, expected, context);
      }
    }
  });

});
