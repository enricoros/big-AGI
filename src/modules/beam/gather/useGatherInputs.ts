import { useShallow } from 'zustand/react/shallow';

import { BeamStoreApi, useBeamStore } from '../store-beam.hooks';
import { useBeamGatherSkip } from '../store-module-beam';

import { GatherInputs, gatherInputsFromRays } from './beam.gather.inputs';


/**
 * Live: what the next merge takes, by the rays and the merge settings. A forecast while Beams are generating, as each counts until it ends.
 * Select only what is shown: the caller re-renders when that changes, not with every Beam that streams or ends.
 */
export function useGatherInputs<T>(beamStore: BeamStoreApi, select: (inputs: GatherInputs) => T): T {
  const skip = useBeamGatherSkip();
  return useBeamStore(beamStore, useShallow(({ rays }) => select(gatherInputsFromRays(rays, skip))));
}
