# AIX - Streaming Updates

How a streaming reply gets to the screen: what a generation tells its caller and when, the pacer that spaces the updates of all streams, and when a streaming reply renders lite. Measurements: [RESULTS.md](../../../tools/develop/firefox-perf/RESULTS.md) of `tools/develop/firefox-perf`.

## Path of an update

`ContentReassembler` applies each particle to the reply as it arrives, then calls the generation's update callback. `_llRouteUpdates` (`aix.client.ts`) decides what the caller gets:

| Update | Route |
|---|---|
| Before the first content | Direct, and only when the particle changed the generator: the model as reported, the resume handle, early metrics |
| Content | Through the pacer when the generation is paced, direct otherwise |
| Final | Direct, after the stream has left the pacer: no paced update follows it |

A generation is paced when its `throttleParallelThreads` is not 0. The callers that draw a stream take the value from `aixThrottleUnits` (`aix.client.throttle.ts`): Chat, the rays and merges of Beam, reattach. It is 0 for a caller that passes nothing, the Call app among them, and while Unlock Refresh is on (AI Inspector, on the builds that have the switch).

An update is a store write and the React render it causes, synchronous, in the same task. Its cost is in that render, and grows with the reply.

## The pacer

`src/common/util/updatePacer.ts`, one for the page (`streamingUpdatePacer`): its streams share one thread. The header of the file has the timeline of three streams.

- **Queue.** A call of the paced callback queues its stream for an update. A stream is in the queue once: a later call keeps its place and replaces its arguments, so the update shows the latest state
- **Turn.** When no update is running and the rest is over, the first stream in the queue whose own interval has passed updates: one stream, in a task of the pacer's own, so it shows a network chunk whole. The interval is 1/20 s on desktop and 1/12 s on mobile
- **Rest.** A turn lasts until the event loop reaches the next task, so its render is in it. The thread then rests for as long as the turn took, 8 ms at least and 1 s at most: updates take half of the thread at most, whatever the replies cost and however many stream. In Safari a turn can include the layout and paint of its update (Results)
- **Wake.** A turn starts from a call, when a stream in the queue is due, or from the pacer's one timer. Where timers are throttled (a hidden tab) the calls keep the streams updating

Contract, for the caller of `pace()`:

- The update applies its change, a store set, before its first await: a turn is timed through the task it runs in, and the final update does not wait for a paced one
- `dispose()` before the final update: the stream leaves the queue, and later calls do nothing. A retry or a reattach of the generation takes a new paced callback
- An update that throws or rejects is logged, and not run again

Tests: `updatePacer.test.ts` runs the pacer on a mocked clock with real tasks; `aix.client.updates.test.ts` covers the route before the first content.

## Lite rendering

`RenderDecayZone` (`src/common/render-decay/`). A chat pane, the rays grid and the merges grid of Beam are one zone each. A zone times the markdown parse of its streaming blocks, and when that gets too costly it decays: the last block of each message that streams renders as `RenderMarkdownLite`. A reply that completes renders in full, and the zone recovers when its last stream ends.

Too costly is said of a parse, not of the parsing per second: the pacer decides how often a block updates, and a higher pace does not turn the same reply lite sooner. A zone decays when the average of its recent parses reaches either:

- 22 ms: a block that updates 15 times a second is then worth a third of the thread. A constant: it does not follow the pacer's pace
- 4 ms and a third of what a turn costs, while the pacer is behind (next section)

The setting is Adaptive Rendering (`labsAdaptiveRendering`): 'auto' as above, 'on' always lite, 'off' never, 'debug' as 'auto' with the lite blocks highlighted and the zone's life in the console.

## The held-back signal

The pacer holds the rate of the updates down as their cost grows, so that rate does not say that streaming got heavy. The pacer says it: `behindTurnMs()` returns what a turn costs on average while the pacer is behind, its streams held back by the cost of their updates, and 0 otherwise.

- Behind: for 1 s, every turn starts more than 250 ms after its stream was queued and its own interval allowed it (under about 4 updates per second for each stream), and half of that time or more goes to turns that cost 8 ms or more, and to their rests
- Not behind: many streams whose updates cost under 8 ms, timers that fire late in a hidden tab, one slow task of the page

The signal is the page's, not a zone's. A zone compares its own parse with it: under a third of a turn, a lighter render would not shorten the turns, and the zone stays full.

## Future improvements

- **Several streams per turn.** Store writes in one task render in one React pass and one layout: more updates per second where a turn costs more than its update (Safari), and the rays of a Beam update together. Needs a budget per turn
- **A pace that follows the cost of an update.** 30 Hz while updates are cheap, easing back as they get costly: smoother text in a single chat or a small Beam. The lite thresholds do not move with it
- **Final updates through the pacer.** A rest between the full renders of replies that complete together: no timer stall of seconds when the replies of a large Beam complete together (Results, fills). Needs a wake that is not a timer, for a hidden tab
- **The Call app paced.** `Telephone.tsx` draws its stream and passes no `throttleParallelThreads`: with `aixThrottleUnits`, one render per turn instead of one per particle
- **`throttleParallelThreads` as on or off.** The pacer reads 0 or not 0: `aixThrottleUnits` and its callers drop a count nothing reads
