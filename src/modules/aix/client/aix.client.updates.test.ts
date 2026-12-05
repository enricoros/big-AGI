/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/modules/aix/client/aix.client.updates.test.ts`
// What the caller of a generation is told before the first content, through the real reassembler and decimator: the
// model name as reported, the resume handle (a reload before the first content must still find it) and early metrics.
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

// relative imports: the root tsconfig excludes tests, so the IDE's inferred project has no '~' paths (tsx and tools/tsconfig do)
import type { DMessageGenerator } from '../../../common/stores/chat/chat.message';

import type { AixWire_Particles } from '../server/api/aix.wiretypes';

import { ContentReassembler } from './ContentReassembler';
import { _llRouteUpdates, type AixChatGenerateContent_LL } from './aix.client';
import { withDecimator } from './withDecimator';


type Op = AixWire_Particles.ChatGenerateOp;

const GENERATOR: DMessageGenerator = { mgt: 'aix', name: 'configured', aix: { vId: 'openai', mId: 'mock' } };
const MODEL: Op = { cg: 'set-model', name: 'reported' };
const HANDLE: Op = { cg: 'set-upstream-handle', handle: { uht: 'vnd.oai.responses', runId: 'resp_1', createdAt: 1_000, expiresAt: 2_000 } };
const HEARTBEAT: Op = { p: '❤' };
const text = (t: string): Op => ({ t });

let disposeDecimator: (() => void) | undefined;
afterEach(() => disposeDecimator?.()); // no deadline left to keep the process alive

/** The update path of a generation, as aix.client wires it: reassembler -> route -> decimator -> caller */
function generation() {
  const told: { name: string, handle: boolean, fragments: number }[] = [];
  const tell = (ll: AixChatGenerateContent_LL): void => {
    told.push({ name: ll.generator.name, handle: !!ll.generator.upstreamHandle, fragments: ll.fragments.length });
  };
  const reassembler = new ContentReassembler(GENERATOR, undefined, undefined, [], true, undefined, undefined, undefined);
  const decimated = withDecimator(1, 'test', tell);
  disposeDecimator = decimated.dispose;
  reassembler.updateCallback = _llRouteUpdates(reassembler.accumulator.generator, tell, decimated);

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
    const { told, receive } = generation();
    // one chunk carries all three: through the decimator, the first two would take the calls that run at once
    await receive(MODEL, HANDLE, text('Hello'));
    assert.deepEqual(told.at(-1), { name: 'reported', handle: true, fragments: 1 });
  });

});
