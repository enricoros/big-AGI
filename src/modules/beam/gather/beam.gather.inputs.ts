import type { StoreApi } from 'zustand';

import { BeamFilterOutcomes, beamFilterReason } from '../beam.filter';
import { BRay, rayHasMergeableContent, rayIsScattering } from '../scatter/beam.scatter';


/**
 * Merge inputs: what a Fusion reads from the Rays, and the wait for them.
 *
 * Starting a merge records the intent to run. While rays are still generating, the fusion holds an
 * `inputsWait` instead of running: the card stays as it was (editable, previous output kept), and
 * everything - instructions, model, history, replies, skip settings - is read when the merge really starts.
 *
 * The wait settles once, and the first cause wins:
 *  - 'ready':     no ray is generating anymore - completed, failed, stopped on its card or removed
 *  - 'merge-now': the user does not wait - merges the replies that are ready, the others keep generating
 *  - 'cancelled': Stop on the merge, its removal or replacement, Stop on all Beams, Beam closing
 *
 * The wait lives in the Beam store, not in a component: unmounting the view does not cancel it, and a
 * headless run gets the same sequencing. Rays restarted or added during the wait extend it. Rays restarted
 * after the merge started do not affect it, as the replies are read once, at start.
 */


/// Inputs ///

export interface GatherInputs {
  ready: BRay[];          // the replies to merge: settled, with content (not empty, not just an error), not skipped
  pendingCount: number;   // still generating: how they end decides
  skippedCount: number;   // with content, left out by the settings: errored or out of tokens
  nextCount: number;      // ready and pending: what a merge requested now would have
}

/**
 * The one classification of the rays, by the merge settings (getBeamGatherSkip): what a merge takes at its start,
 * what Use and Copy of all Beams take, and what the counts show while it changes (useGatherInputs).
 */
export function gatherInputsFromRays(rays: BRay[], skip: BeamFilterOutcomes): GatherInputs {
  const ready: BRay[] = [];
  let pendingCount = 0, skippedCount = 0;
  for (const ray of rays) {
    // not settings: a running reply is waited for, one without content has nothing to merge
    if (rayIsScattering(ray)) pendingCount++;
    else if (!rayHasMergeableContent(ray)) continue;
    // settings: by how it ended
    else if (beamFilterReason(ray.status, skip)) skippedCount++;
    else ready.push(ray);
  }
  return { ready, pendingCount, skippedCount, nextCount: ready.length + pendingCount };
}


/// Wait ///

type GatherInputsWaitOutcome = 'ready' | 'merge-now' | 'cancelled';

export interface GatherInputsWait {
  readonly outcome: Promise<GatherInputsWaitOutcome>; // always settles, never rejects
  readonly mergeNow: () => void;
  readonly cancel: () => void;
}

export function gatherInputsWait(beamStore: Pick<StoreApi<{ rays: BRay[] }>, 'subscribe'>): GatherInputsWait {

  let resolveOutcome: (o: GatherInputsWaitOutcome) => void = () => { /* replaced synchronously below */ };
  const outcome = new Promise<GatherInputsWaitOutcome>(resolve => resolveOutcome = resolve);

  // the first to settle wins, the rest are no-ops
  const settle = (o: GatherInputsWaitOutcome) => {
    unsubscribe();
    resolveOutcome(o);
  };

  // runs on every streamed token: bails at the first ray still generating
  const unsubscribe = beamStore.subscribe(({ rays }) => {
    if (!rays.some(rayIsScattering))
      settle('ready');
  });

  return {
    outcome,
    mergeNow: () => settle('merge-now'),
    cancel: () => settle('cancelled'),
  };
}
