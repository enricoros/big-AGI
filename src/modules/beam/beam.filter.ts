import type { BeamStatus } from './beam.status';


/**
 * Beam filter: whether a reply is left out by how it ended, and why. Pure: no store, no React.
 * Read by the merge inputs, with the merge's own settings (store-module-beam).
 */

/** The endings to leave out. A stopped reply has no entry: the stop was the user's choice. */
export interface BeamFilterOutcomes {
  errored: boolean;      // status 'failed'
  outOfTokens: boolean;  // status 'truncated'
}

export type BeamFilterReason = 'errored' | 'out-of-tokens';

/** Why this ending is left out, or null when it stays. */
export function beamFilterReason(status: BeamStatus, leaveOut: BeamFilterOutcomes): BeamFilterReason | null {
  return (status === 'failed' && leaveOut.errored) ? 'errored'
    : (status === 'truncated' && leaveOut.outOfTokens) ? 'out-of-tokens'
      : null;
}
