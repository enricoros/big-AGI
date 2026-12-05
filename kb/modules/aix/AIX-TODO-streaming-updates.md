# TODO: streaming updates, from one per particle to one per drained backlog

Status: step 0 done; step 1 and step 3 in part, measured on the app in Firefox and Chrome (`tools/develop/firefox-perf/README.md`, Results). The slow-script bar of the issue was not reproduced on either build. Steps 2, 4 and 5 not started, order and deployment to be decided. Issue #1255.

## Problem

While a reply streams, `ContentReassembler` calls the update callback after every particle, and `withDecimator` decides per call whether to run it. Each run is a store write, then a synchronous React render.

- **No rest after a slow update.** An update is in flight until its task is over, and the idle space after it is 20 ms whatever it cost. A stream whose render outlasts its interval (67 ms at 1 unit) renders once per task, back to back
- **Render per particle, undecimated.** A caller at 0 units (reattach, Unlock Refresh) bypasses the decimator: every particle of a network chunk renders, in one task, with no paint in between
- **Stale leading edge.** An update that runs at once shows the state as of the first particle of a network chunk; the rest of the chunk, already received, waits for the deferred timer
- **No budget across streams.** One timer per stream. The units are a count the caller takes at the start (`aixThrottleUnits`: panes, rays, merges), and the total rate grows as 15 x sqrt(N): 42 store writes per second for 8 rays
- **A count is not a load.** A ray restarted alone in a 24-ray Beam updates 3 times per second while nothing else streams

Measured on a model of this flow: the real `withDecimator` on simulated network, timer and message tasks (80 particles/s for 4 s, 1 unit; not a browser profile):

| Render | Updates | Longest task | Thread busy |
|---|---|---|---|
| 50 ms | 55 | 50 ms | 67% |
| 80 ms | 41 | 80 ms | 80% |
| 200 ms | 19 | 200 ms | 89% |

With 8 rays at 8 units the thread is 99% busy from 25 ms per render.

## Steps

Each step ships alone. The gate is `tools/develop/firefox-perf`, scenarios M3 (restarts), M4 (regenerate, tool-heavy) and M5 (full markdown), against the previous step as baseline.

| | Change | Removes | Changes for callers |
|---|---|---|---|
| 0 | Units from one function (`aix.client.throttle.ts`); Unlock Refresh reset, off where the build has no switch; the accumulator immutable by type | units of 1 for a single ray and for a merge; a stored flag that no switch shows | done |
| 1 | The test: N particles in one task, a callback slower than the interval, one update expected (`withDecimator.test.ts`). Counters in development: updates, particles per update, cost of an update through its render | nothing: the numbers every later step is judged by | test done, counters open |
| 2 | The reassembler signals once per drained backlog, and only when a particle changed the state | render per particle for undecimated callers; the stale leading edge; updates for particles that change nothing (heartbeats, debug) | an undecimated caller gets one update per chunk, not per particle |
| 3 | An update is in flight until its task is over, its render included; the hold lasts at least what the update cost | render per particle for decimated streams; saturation by one slow stream (M5) | in flight done, the hold by cost open |
| 4 | One pacer for all streams: one queue, one update per task, the thread rests in between | the sqrt growth; the counts, so `throttleParallelThreads` becomes on or off | callers stop passing panes, rays, merges |
| 5 | Leftovers, below | | |

### Step 2

- Where: `ContentReassembler.#processWireBacklog`. The `await` on the callback, the `contentStarted` argument and the final update outside the decimator stay
- A particle that awaits (an image decode, the 500 ms placeholder hold) keeps the pass open: particles that arrive meanwhile join it, and one signal follows
- Depends on step 0: a signal reads the accumulator after any number of particles, and the types guarantee that no value it holds changes later
- Callers that count updates: `imageCaptionFromImage` advances its progress by one per update
- Unlock Refresh then means every chunk, not every token

### Step 3 and 4

Step 3 is built in part: an update is over when the event loop turns (`withDecimator.ts`), and no rest follows it; measured on the app in Results. The rest for as long as the update took, and step 4 as streams that update in turns, one at a time, with that rest shared, were prototyped and measured, not merged (`tools/develop/firefox-perf/README.md`, Results).

### Step 5

- Reattach passes 0 (`ChatMessageList.tsx`, `beam.reattach.ts`): a replay re-sends the run from the start, every particle a store write. To `aixThrottleUnits`, now that a decimated stream updates once per task
- Past `_llToDMessageGuts` the fragments are typed mutable again: a caller can still write into what the accumulator holds
- The markdown renderer loads through `React.lazy`. When a session's first markdown block mounts as a completed reply, that reply is parsed again after each later completion: 19 to 23 extra parses at 24 rays (Results). A trial that renders the loaded renderer directly, without `React.lazy`, had none; not landed

## Deployment

Proposed, one step per release:

1. Behind a constant, on in development builds
2. A switch in the AI Inspector, on the builds that have Unlock Refresh (`aix.client.throttle.ts`), default off: A/B on the same session
3. Default on, after the gate; the switch stays one release as the way back
4. Switch and old path removed

Step 2 changes what every streaming caller receives, so it takes all four. Steps 1 and 3 change no contract: straight to default.

## Open questions

- Whether step 2 is still worth its size. Left for it: the stale leading edge, undecimated callers, and updates for particles that change nothing
- Whether Unlock Refresh survives step 2, or the Inspector's "Disable Streaming" is diagnostic enough
- Whether the units survive until step 4, or step 3 already makes them a constant 1
- Rates of 20 Hz for one stream and 5 Hz each at 24: measured and not taken (Results). Trigger to revisit: step 4
