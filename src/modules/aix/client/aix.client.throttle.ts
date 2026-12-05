/**
 * Streaming update throttle: the one place that decides whether a generation drawn in the UI is paced.
 *
 * A generation takes `throttleParallelThreads` (AixClientOptions): 0 sends every update, 1 or more paces them
 * (updatePacer). The pacer measures what the updates cost and does not read the count: it stays in the signature until
 * the callers are changed. A caller that draws the stream gets the value here, from the count of its own surface:
 *  - Chat: the open panes
 *  - Beam: the rays for a ray, the merges for a merge - all of them, however many are started
 *  - Reattach, in Chat and Beam: 1, as a replay re-sends the run from its start, in as many particles as it took
 *
 * Not from here: callers that draw nothing or pass a fixed number of their own, and the Call app, which draws unpaced.
 * Doc: kb/modules/aix/AIX-streaming-updates.md
 */

import { useShallow } from 'zustand/react/shallow';

import { Release } from '~/common/app.release';
import { useUXLabsStore } from '~/common/stores/store-ux-labs';


/**
 * @param parallelViews views that stream side by side on the caller's surface, this one included
 * @returns the generation's `throttleParallelThreads`: 0 while Unlock Refresh is on, 1 or more otherwise
 */
export function aixThrottleUnits(parallelViews: number): number {
  if (_isUnlockRefreshOn()) return 0;
  return Math.max(1, parallelViews);
}


/// Unlock Refresh - draws every update: a diagnostic switch in the AI Inspector, not a setting

// [codeline seam] where the switch exists. Open-source builds: development builds
const isUnlockRefreshAvailable = (): boolean => Release.IsNodeDevBuild;
const useUnlockRefreshAvailable = (): boolean => Release.IsNodeDevBuild;

/** Off where the switch does not exist: a stored value cannot act on a build that cannot show it */
function _isUnlockRefreshOn(): boolean {
  return isUnlockRefreshAvailable() && useUXLabsStore.getState().labsDrawEveryToken;
}

/** The switch: `available` false hides it */
export function useAixUnlockRefresh() {
  const available = useUnlockRefreshAvailable();
  const [stored, setUnlockRefresh] = useUXLabsStore(useShallow(state => [state.labsDrawEveryToken, state.setLabsDrawEveryToken]));
  return { available, unlockRefresh: available && stored, setUnlockRefresh };
}
