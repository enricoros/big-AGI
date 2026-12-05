/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/modules/aix/client/aix.client.updates.test.ts`
// What the caller of a generation is told before the first content, through the real reassembler and pacer: the
// model name as reported, the resume handle (a reload before the first content must still find it) and early metrics.
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

// relative imports: the root tsconfig excludes tests, so the IDE's inferred project has no '~' paths (tsx and tools/tsconfig do)
import type { DMessageGenerator } from '../../../common/stores/chat/chat.message';

import type { AixWire_Particles } from '../server/api/aix.wiretypes';

import { ContentReassembler } from './ContentReassembler';
import { _llRouteUpdates, type AixChatGenerateContent_LL } from './aix.client';
import { createUpdatePacer } from '../../../common/util/updatePacer';


type Op = AixWire_Particles.ChatGenerateOp;

const GENERATOR: DMessageGenerator = { mgt: 'aix', name: 'configured', aix: { vId: 'openai', mId: 'mock' } };
const MODEL: Op = { cg: 'set-model', name: 'reported' };
const HANDLE: Op = { cg: 'set-upstream-handle', handle: { uht: 'vnd.oai.responses', runId: 'resp_1', createdAt: 1_000, expiresAt: 2_000 } };
const HEARTBEAT: Op = { p: '❤' };
const text = (t: string): Op => ({ t });

let disposePaced: (() => void) | undefined;
afterEach(() => disposePaced?.()); // no timer left to keep the process alive

/** The event loop turns: a paced update runs in a task of the pacer's own */
const nextTask = () => new Promise<void>(resolve => setImmediate(resolve));

/** The update path of a generation, as aix.client wires it: reassembler -> route -> pacer -> caller */
function generation(now?: () => number) {
  const told: { name: string, handle: boolean, fragments: number }[] = [];
  const tell = (ll: AixChatGenerateContent_LL): void => {
    told.push({ name: ll.generator.name, handle: !!ll.generator.upstreamHandle, fragments: ll.fragments.length });
  };
  const reassembler = new ContentReassembler(GENERATOR, undefined, undefined, [], true, undefined, undefined, undefined);
  const paced = createUpdatePacer(now).pace('test', tell);
  disposePaced = paced.dispose;
  reassembler.updateCallback = _llRouteUpdates(reassembler.accumulator.generator, tell, paced);

  /** A network chunk: its particles are processed in one task */
  const receive = async (...chunk: Op[]): Promise<void> => {
    for (const op of chunk)
      reassembler.enqueueWireParticle(op);
    await reassembler.waitForWireComplete();
  };
  return { told, receive };
}


describe('generator updates before the content', () => {

  it('tells the caller the reported model and the resume handle as they arrive, and nothing for a heartbeat', async () => {
    const { told, receive } = generation();
    await receive(HEARTBEAT, MODEL, HEARTBEAT);
    assert.deepEqual(told, [{ name: 'reported', handle: false, fragments: 0 }]);
    await receive(HANDLE, HEARTBEAT);
    assert.deepEqual(told, [{ name: 'reported', handle: false, fragments: 0 }, { name: 'reported', handle: true, fragments: 0 }]);
  });

  it('does not hold the first content behind them', async () => {
    // a clock that stands still: a rest never ends. Through the pacer, the model and the handle would take a turn, and the
    // content would wait behind its rest for good
    const { told, receive } = generation(() => 0);
    await receive(MODEL, HANDLE);
    await nextTask();
    await receive(text('Hello'));
    await nextTask();
    assert.deepEqual(told.at(-1), { name: 'reported', handle: true, fragments: 1 });
  });

});
