# Firefox perf

Heavy Beam sessions replayed in a separate Firefox with the Gecko profiler on, against a production build and a mock
OpenAI service, so a fix can be measured before and after (#1255, #1211).

Two measures:
- **longest main-thread task per phase** (`longtasks.sh`, from the profile): Firefox shows "This page is slowing down
  Firefox" when one task keeps running script for 10 s (`dom.max_script_run_time`)
- **page response time** while replies stream (the cycle line of the log): how long the page takes to answer a query,
  which is how long its main thread was busy. A saturated page answers in 80+ ms, an idle one in a few

Each phase also logs the stalls a 50 ms timer saw, frame rate, storage writes, DOM size and the content process memory.
`--renders` adds the React components rendered per commit, and for the app's own why: the props that changed.

## Setup

Once:

```bash
# a dedicated Firefox with updates off: launching the everyday install can start its staged update
mkdir -p ~/Applications && cp -cR /Applications/Firefox.app ~/Applications/FirefoxTest.app
mkdir -p ~/Applications/FirefoxTest.app/Contents/Resources/distribution
echo '{"policies":{"DisableAppUpdate":true,"DisableTelemetry":true}}' > ~/Applications/FirefoxTest.app/Contents/Resources/distribution/policies.json

npm i -g @firefox-devtools/profiler-cli   # profile queries (longtasks.sh); jq too
```

Elsewhere, set `FF_BIN` to the Firefox binary. `--slowcpu` uses macOS `taskpolicy` (efficiency cores on Apple Silicon).

## Run

From the repository root, three terminals:

```bash
node tools/develop/firefox-perf/service.mjs                    # mock OpenAI on 8797, control on 8798
zsh tools/develop/firefox-perf/serve.sh 3417                   # the working tree, production build
zsh tools/develop/firefox-perf/serve.sh 3418 <git-ref>         # optional: a baseline, in a worktree under $TMPDIR
```

Then a scenario, on one build or on both:

```bash
node tools/develop/firefox-perf/run.mjs --out /tmp/ff-m1 --profile --rays 24 --textKB 160 --cycles 0 --historyMB 30 --navigate 2 --slowcpu
zsh tools/develop/firefox-perf/longtasks.sh /tmp/ff-m1/profile.json

zsh tools/develop/firefox-perf/ab.sh m1 http://127.0.0.1:3418 http://127.0.0.1:3417 --rays 24 --textKB 160 --cycles 0 --historyMB 30 --navigate 2 --slowcpu
```

The test Firefox opens a window: leave it alone during a run, input changes the measurement. A profile opens at
profiler.firefox.com (Load a profile from file) or with `profiler-cli load`.

## Scenarios

| Name | Arguments | Reproduces |
|---|---|---|
| M1 remount | `--rays 24 --textKB 160 --cycles 0 --historyMB 30 --navigate 2 --slowcpu` | returning to a chat with a finished 24-ray Beam, opening a heavy chat |
| M2 burst | `--rays 24 --textKB 300 --cycles 0 --profileWindow 120` | 24 large replies finishing together |
| M3 restarts | `--rays 24 --textKB 150 --restart 6 --cycles 1 --pace 4 --watch 500 --slowcpu` (no `--profile`) | 6 rays restarted while 18 large ones stay on screen |
| M4 regenerate, tool-heavy | `--rays 24 --restart 6 --cycles 1 --adaptive on --slowcpu --searches 80 --reasoning 60 --watch 330 --renders --ublock <xpi>` | #1255 as reported: 6 rays of a finished Beam regenerated, each with dozens of search steps before its text |
| M5 regenerate, full markdown | `--rays 24 --restart 6 --cycles 1 --adaptive off --watch 200` (or `--restart 2`) | large replies streaming in parallel with full rendering: each update costs more than the decimator's interval |

More load: `--openReasoning` (opens the streaming reasoning), `--scroll`, `--merges 10`, `--resize`, `--cycles 3`,
`--ublock <uBlock Origin .xpi>`, `--adaptive on`, `--pace 0` (each answer in one burst, like a Pro replay), `--batch 20`
(20 stream events per network chunk at the same rate, as a real network or a relay delivers them: the client processes a
chunk in one task), `--files 3` (container files cited early in each regenerated report: hosted-file chips on screen while
it streams). `--renders` also writes the full counts to `renders-cycle-<n>.json`.

## Results

2026-11-27, Apple Silicon, Firefox 160, one run per cell. Page response is median / p90 / max.

Before: `main` at 066e4cccd7a. After: the step chips, tool parts and hosted files memoized.

| Scenario | Before | After |
|---|---|---|
| M4 page response | 82 / 111 / 166 ms | 4 / 11 / 92 ms |
| M4 components rendered per commit, at 44 steps | about 1,000 | about 58 |
| `--restart 2 --files 3 --textKB 40 --renders`: components rendered per commit | 134, with the steps already memoized | 54 |
| M3 with `--adaptive on --ublock <xpi>`: page response; timer stalls | 11 / 38 / 433 ms; 14, 4.6 s in all | 4 / 13 / 307 ms; 7, 2.9 s in all |
| M5 with 2 rays: first reply on screen at 200 s; page response | 59 KB, stuck from 50 KB on | 64 KB; 22 / 79 / 98 ms: not addressed |
| M5 with 6 rays: the same | not measured | 24 KB; 72 / 87 / 98 ms: not addressed |
| M1 return to the Beam: longest task | 11.4 - 13.8 s | not addressed |
| M2 worst timer stall; fill time | 8.0 s; 13.9 s | not addressed |

The stalls left on M3 are the 6 replies completing: each renders its 150 KB as full markdown once, about 0.45 s on the
efficiency cores.

M5 exercises the decimator (`withDecimator.ts`), changed in the round below. Measured in this round and not landed, as
it changes the pacing of every stream: a decimator whose streams update in turns and rest as long as each update took
showed all that arrived on M5 with 6 rays (121 KB; 1 / 32 / 80 ms). Per-stream pacing alone kept the display current but
stalled in bursts (41 / 321 / 415 ms).

M1 and M2 are the cost of parsing every large block again when it mounts. A parse cache with one full rendering per
task measured 2.7 - 3.3 s on M1; it is not landed: it holds about 24 bytes of heap per cached source character, and
large blocks show unformatted for a frame.

2026-12-04, same machine, Firefox 160 and Chrome 157, one run per cell.

Before: `main` at df0b0f43a7b. After: the resume handle, reported model and early metrics sent before the content, an
update in flight until its task is over, no free pass (`withDecimator.ts`).

| Scenario | Before | After |
|---|---|---|
| M5 with 6 rays: page response; first reply on screen at 200 s | 13 / 328 / 725 ms; 77 KB | 18 / 186 / 439 ms; 111 KB |
| M5 with 6 rays and `--batch 20`: the same | 65 / 366 / 381 ms; 99 KB | 3 / 132 / 500 ms; 136 KB |
| M5 with 6 rays, `--batch 20 --slowcpu`: the same | 438 / 685 / 1137 ms; 34 KB | 105 / 579 / 821 ms; 77 KB |
| M3: page response; timer stalls | 3 / 24 / 642 ms; 17, 6.8 s in all | 3 / 35 / 619 ms; 14, 6.6 s in all |
| M4: page response | 3 / 8 / 22 ms | 3 / 8 / 34 ms |
| `--rays 100 --textKB 200 --restart 48 --batch 20 --adaptive off --watch 240`: page response; first reply on screen | 821 / 1158 / 1725 ms; 39 KB | 116 / 354 / 827 ms; 123 KB |

The `--slowcpu` row ran with the window partly covered. A second run with a visible window, on builds that also log
every update and parse, gave 515 / 915 / 1267 ms and 33 KB against 230 / 614 / 978 ms and 74 KB.

That logged run, before against after: 2250 against 1541 updates, 104,619 against 161,575 particles processed, 111.6 s
against 96.0 s of markdown parsing in 205 s. Where a markdown parse outlasted the hold (327 ms at 24 rays), the next
update of the same stream followed within 10 ms before (10 of 10 cases in two logged runs) and in no case after (0 of
33). In a logged run of the same scenario with `--textKB 300 --pace 1 --watch 300`, the longest silence in the update
log was 0.57 s before and 0.99 s after, and page response peaked at 1.7 s and 1.2 s: the slow-script bar of #1255 was not
reproduced. Longest task per phase is missing for this round: `longtasks.sh` returned nothing on these profiles.

The same M5 with `--batch 20`, run by a page-side script in the everyday browsers (not in this folder): Firefox 161,
worst blocks of 6.5 s before and 0.47 s after; Chrome 157, 0.76 s and 0.45 s.

Measured and not taken: rates of 20 Hz for one stream and 5 Hz each at 24 gave fewer frames (30.8 against 35.6 fps on
M5 with `--batch 20`) and more stall time (67 s against 41 s).

Burst fill (`--cycles 0`), before and after alike: when a session's first markdown block mounts as a completed reply,
that reply is parsed again after each later completion, in renders that do not commit. 19 to 23 extra parses (1.5 to
1.8 s of a 7 to 9 s fill) at 24 rays; 102 to 108 (12.6 to 13.1 s) at 100 rays of 200 KB, where the fill takes 26 to 28 s
without them and 37 to 39 s with them. A trial that renders the loaded markdown renderer directly, without `React.lazy`, had
none (25.5 to 26.0 s); not landed.

## Limits

- The mock serves HTTP/1.1, where Firefox opens 6 connections per host; the test profile raises that limit, as vendor APIs
  serve HTTP/2.
- Efficiency cores stand in for a slower machine. On them the profiler samples sparsely and timers coalesce: trust the
  LongTask markers over the probe stalls.
- A covered or minimized test window is hidden: its timers run once a second, so the stall probe reads 950 ms gaps, the
  frame rate drops, and deferred updates slow down. The cycle line counts the hidden samples; page response time and
  the LongTask markers stay valid, but a hidden run does less work than a visible one.
- Answers are synthetic markdown; real reports can parse slower (math, long tables).
- The hosted build (`dev`) needs its database to start, so it does not run here.
- `serve.sh <port> <ref>` leaves a worktree: `git worktree list` shows it, `git worktree remove` drops it.
