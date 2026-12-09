/// <reference types="node" />

// Reassembly units: one fragment per redacted block, and text after reasoning or a hosted operation starts its own fragment, in wire order.
// Run: `NODE_ENV=development npx tsx --test src/modules/aix/client/ContentReassembler.test.ts`

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AixWire_Particles } from '../server/api/aix.wiretypes';
import type { DMessageFragment } from '../../../common/stores/chat/chat.fragments';

import { ContentReassembler } from './ContentReassembler';


// particle factories
const text = (t: string): AixWire_Particles.ChatGenerateOp => ({ t });
const reasoning = (t: string): AixWire_Particles.ChatGenerateOp => ({ p: 'tr_', _t: t });
const signature = (s: string): AixWire_Particles.ChatGenerateOp => ({ p: 'trs', signature: s });
const redacted = (data: string): AixWire_Particles.ChatGenerateOp => ({ p: 'trr_', _data: data });
const op = (opId: string, state?: 'done'): AixWire_Particles.ChatGenerateOp => ({ p: 'vp', opId, text: state ? 'Search completed' : 'Searching the web...', mot: 'search-web', ...(state ? { state } : {}) });
const end: AixWire_Particles.ChatGenerateOp = { cg: 'end', terminationReason: 'done-dialect', tokenStopReason: 'ok' };

/** Reassembles a particle sequence the way the client does, and reduces the stored fragments to comparable shapes */
async function reassemble(...particles: AixWire_Particles.ChatGenerateOp[]): Promise<string[]> {
  const reassembler = new ContentReassembler({ mgt: 'named', name: 'test' }, undefined, undefined, [], true);
  for (const particle of [...particles, end])
    reassembler.enqueueWireParticle(particle);
  await reassembler.waitForWireComplete();
  return reassembler.finalizeReassembly().fragments.map(_shape);
}

function _shape(fragment: DMessageFragment): string {
  if (fragment.ft === 'content' && fragment.part.pt === 'text')
    return `text:${fragment.part.text}`;
  if (fragment.ft === 'void' && fragment.part.pt === 'ma')
    return `ma:${fragment.part.aText}|sig:${fragment.part.textSignature ?? '-'}|rd:${(fragment.part.redactedData ?? []).join(',') || '-'}`;
  return 'part' in fragment ? `${fragment.ft}:${fragment.part.pt}` : fragment.ft;
}


describe('ContentReassembler: reasoning units', () => {

  it('stores each redacted block as its own reasoning fragment', async () => {
    assert.deepEqual(await reassemble(redacted('d1'), redacted('d2'), redacted('d3'), text('Answer.')), [
      'ma:|sig:-|rd:d1',
      'ma:|sig:-|rd:d2',
      'ma:|sig:-|rd:d3',
      'text:Answer.',
    ]);
  });

  it('keeps a redacted block apart from the signed thinking before it', async () => {
    assert.deepEqual(await reassemble(reasoning(''), reasoning('think'), signature('s1'), redacted('d1'), text('Answer.')), [
      'ma:think|sig:s1|rd:-',
      'ma:|sig:-|rd:d1',
      'text:Answer.',
    ]);
  });

  it('keeps text after a redacted block after it, instead of growing the text before it', async () => {
    assert.deepEqual(await reassemble(text('Before.'), redacted('d1'), text('After.')), [
      'text:Before.',
      'ma:|sig:-|rd:d1',
      'text:After.',
    ]);
  });

  it('keeps text after a signature-only unit after it', async () => {
    assert.deepEqual(await reassemble(text('Before.'), signature('s1'), text('After.')), [
      'text:Before.',
      'ma:|sig:s1|rd:-',
      'text:After.',
    ]);
  });

});


describe('ContentReassembler: text around hosted operations', () => {

  it('stores the text after a hosted operation as its own fragment, without a spacer', async () => {
    assert.deepEqual(await reassemble(text('I will search.'), op('srvtoolu_1'), op('srvtoolu_1', 'done'), text('Found it.')), [
      'text:I will search.',
      'text:Found it.',
    ]);
  });

  it('keeps the chunks of the text after a hosted operation in one fragment', async () => {
    // the first chunk removes the placeholder before its text opens, so no removed placeholder ever sits before the open
    // text fragment: the cursor shift in _spliceFragment is defensive, not reachable from particle order
    assert.deepEqual(await reassemble(text('Intro.'), op('srvtoolu_1'), text('Found '), text('it.'), text(' Done.')), [
      'text:Intro.',
      'text:Found it. Done.',
    ]);
  });

});
