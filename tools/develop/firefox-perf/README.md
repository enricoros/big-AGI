# Firefox perf

Heavy Beam sessions replayed against a production build and a mock OpenAI service, so a change is measured before and
after (#1255, #1211). The runs of record are in a dedicated Firefox with the Gecko profiler on; the same scenario also
runs in any browser, without a profiler. Measurements made so far: `RESULTS.md`.

## Measures

- **Longest main-thread task per phase**, from the profile. Firefox shows "This page is slowing down Firefox" when one
  task keeps running script for 10 s (`dom.max_script_run_time`)
- **Page response time** while replies stream: how long the page takes to answer a query, which is how long its main
  thread was busy. A saturated page answers in 80+ ms, an idle one in a few
- **What the first reply shows** when the cycle ends: a display that fell behind its stream shows less than arrived
- Per phase: the stalls a 50 ms timer saw, frame rate, storage writes, DOM size, the content process memory

## Tools

| File | Purpose | When |
|---|---|---|
| `service.mjs` | The mock OpenAI service, and a control port that sets how the next answers are delivered | Running during every run |
| `serve.sh` | Builds a tree for production and serves it: the working tree, or any commit in a build tree of its own | Once per build to measure |
| `run.mjs` | One measured session in the test Firefox: fill a Beam, regenerate rays, navigate, resize, merge | The measurement of record |
| `ab.sh` | `run.mjs` on two served builds with the same arguments, then `longtasks.sh` on each | Before against after |
| `longtasks.sh` | Long tasks per phase, from a profile | After `run.mjs --profile` |
| `run-anybrowser.mjs` | The fill and one regeneration cycle in Chrome, Safari or the everyday Firefox | To confirm a result in other engines |
| `trace-patch.mjs` | Adds a log of every update and markdown parse to a build tree | When a number needs its cause |
| `report.mjs` | Prints what a trace, a recorded fill or a `run-anybrowser.mjs` report holds | After a traced or recorded run |

Parts, not run by hand: `firefox.mjs` launches the test Firefox for `run.mjs`; `page/` holds the scripts that run
inside the app's page (`driver.js` is the scenario for `run-anybrowser.mjs`, the `probe-*.js` files measure).

Every tool starts with its arguments and what it prints.

## Setup

Once:

```bash
# a dedicated Firefox with updates off: launching the everyday install can start its staged update
mkdir -p ~/Applications && cp -cR /Applications/Firefox.app ~/Applications/FirefoxTest.app
mkdir -p ~/Applications/FirefoxTest.app/Contents/Resources/distribution
echo '{"policies":{"DisableAppUpdate":true,"DisableTelemetry":true}}' > ~/Applications/FirefoxTest.app/Contents/Resources/distribution/policies.json

npm i -g @firefox-devtools/profiler-cli   # profile queries (longtasks.sh); jq too
```

Elsewhere than macOS: set `FF_BIN` to the Firefox binary and `CHROME_BIN` to Chrome's. macOS only: `--slowcpu`
(`taskpolicy`, efficiency cores on Apple Silicon) and `run-anybrowser.mjs --browser chrome|firefox|safari` (`open`).
`run-anybrowser.mjs --h2` needs `openssl`.

## Use

All commands run from the repository root.

### Serve

Three terminals, left running:

```bash
node tools/develop/firefox-perf/service.mjs               # mock OpenAI on 8797, control on 8798
zsh tools/develop/firefox-perf/serve.sh 3417              # after: the working tree
zsh tools/develop/firefox-perf/serve.sh 3418 main         # before: a commit, by any git ref
```

`serve.sh` prints the commit it serves, builds (minutes), then serves until stopped. A ref is built in its own tree
under `$TMPDIR`; the first build of a ref also runs `npm ci`.

### Before against after

```bash
zsh tools/develop/firefox-perf/ab.sh m5 http://127.0.0.1:3418 http://127.0.0.1:3417 --rays 24 --restart 6 --cycles 1 --adaptive off --watch 200
```

The test Firefox opens a window for each build in turn: leave it visible and alone, input changes the measurement. Per
build it prints the phase lines of the run, then the long tasks. Their shape, with placeholder numbers:

```
=== m5 [base] http://127.0.0.1:3418 -> <dir>
fill done in 8.1s, window hidden in 0 of 4 samples
after fill {"stalls":3,"stallMs":2100,"worst":[1200,600,300]
cycle 1 done in 203s, first reply shows 111 KB, page response 18/186/439 ms (median/p90/max of 64), 35.6 fps {"stalls":...
phase:fill                 longest    412 ms  (9 tasks >= 200 ms,   2710 ms total)
phase:cycle-1              longest    380 ms  (41 tasks >= 200 ms,  11200 ms total)
```

Read, on the cycle line: the page response time, what the first reply shows, the frame rate; then the stalls (count,
total, the worst ones). A cycle line that says `window hidden in N samples` is not comparable: run it again. Read, on
the long-task lines: the longest task of each phase against the 10 s of the slow-script bar. One run per build is one
sample: repeat before concluding from a small difference.

### One run

```bash
node tools/develop/firefox-perf/run.mjs --out /tmp/ff-m1 --app http://127.0.0.1:3417 --profile --rays 24 --textKB 160 --cycles 0 --historyMB 30 --navigate 2 --slowcpu
zsh tools/develop/firefox-perf/longtasks.sh /tmp/ff-m1/profile.json
```

The same lines go to `<out>/run.log`. `<out>/profile.json` opens at profiler.firefox.com (Load a profile from file) or
with `profiler-cli load`; each phase is a `phase:<name>` mark in it. `--renders` adds the React components rendered per
commit, and for the app's own why: the props that changed (`renders-cycle-<n>.json`). `--record` adds what each ray
showed during the fill (`record.json`, for `report.mjs`).

### Another browser

```bash
node tools/develop/firefox-perf/run-anybrowser.mjs --out /tmp/ab-chrome --app http://127.0.0.1:3417 --label after --rays 24 --restart 6 --batch 20 --h2
node tools/develop/firefox-perf/run-anybrowser.mjs --out /tmp/ab-safari --app http://127.0.0.1:3417 --label after --browser safari --rays 24 --restart 6 --batch 20
```

The first opens a Chrome of its own (throwaway profile, background throttling off) and closes it at the end. The second
opens a tab in the everyday Safari: keep that window visible, and close the tab when it says the run is done. It prints
one line per report, of this shape:

```
after [Chrome/158] cycle done in 197 s, first reply shows 136 KB, task wait 0/62/324 ms, timer lateness 11/222/525 ms (median/p90/max), 36.6 fps, 230 stalls, 54.7 s in all, worst [447,437,407,398,387] ms, long tasks 356, longest 121 ms
```

Task wait is how long a task queued on the page waits for the main thread, sampled 4 times a second: the page response
time of `run.mjs`, measured from inside. Chrome also reports long tasks. `--mode fill` measures the fill alone and
records it; `report.mjs <out>/<label>-done.json` prints the record.

### The cause of a number

A traced build logs every update that reaches a generation's caller and every markdown parse:

```bash
zsh tools/develop/firefox-perf/serve.sh 3419 main trace
node tools/develop/firefox-perf/run.mjs --out /tmp/ff-trace --app http://127.0.0.1:3419 --rays 24 --restart 6 --cycles 1 --adaptive off --watch 200
node tools/develop/firefox-perf/report.mjs /tmp/ff-trace/aixlog.json
```

`report.mjs` prints, for the fill and for each cycle: the updates per generation, the text each had applied as time
went on, the parses and their cost by text size, texts parsed more than once, how soon a generation's next update
follows the parses of its previous one, and the longest silences in the log. Compare a traced build only with a traced
build. `trace-patch.mjs` lists the log's entries; `run-anybrowser.mjs` saves the log of a traced build too.

## Scenarios

Arguments of `run.mjs`, also after the URLs of `ab.sh`.

| Name | Arguments | Reproduces |
|---|---|---|
| M1 remount | `--rays 24 --textKB 160 --cycles 0 --historyMB 30 --navigate 2 --slowcpu` | returning to a chat with a finished 24-ray Beam, opening a heavy chat |
| M2 burst | `--rays 24 --textKB 300 --cycles 0 --profileWindow 120` | 24 large replies finishing together |
| M3 restarts | `--rays 24 --textKB 150 --restart 6 --cycles 1 --pace 4 --watch 500 --slowcpu` (no `--profile`) | 6 rays restarted while 18 large ones stay on screen |
| M4 regenerate, tool-heavy | `--rays 24 --restart 6 --cycles 1 --adaptive on --slowcpu --searches 80 --reasoning 60 --watch 330 --renders --ublock <xpi>` | #1255 as reported: 6 rays of a finished Beam regenerated, each with dozens of search steps before its text |
| M5 regenerate, full markdown | `--rays 24 --restart 6 --cycles 1 --adaptive off --watch 200` (or `--restart 2`) | large replies streaming in parallel with full rendering: each update costs more than a stream's own interval |

More load: `--openReasoning` (opens the streaming reasoning), `--scroll`, `--merges 10`, `--resize`, `--cycles 3`,
`--ublock <uBlock Origin .xpi>`, `--adaptive on`, `--pace 0` (each answer in one burst, like a Pro replay), `--batch 20`
(20 stream events per network chunk at the same rate, as a real network or a relay delivers them: the client processes a
chunk in one task), `--files 3` (container files cited early in each regenerated report: hosted-file chips on screen while
it streams), `--slowcpu` (the page on the efficiency cores).

`--adaptive off` is the worst case, not the app: the default (`auto`) renders streaming blocks lighter once a parse
gets costly, or once the pacer is behind. A change to the pacer can move the second, so run M5 and the 100-ray scenario
at the default too.

`run-anybrowser.mjs` takes `--rays`, `--restart`, `--watch`, `--textKB`, `--pace`, `--batch` and `--adaptive` (default
`off`, where `run.mjs` defaults to `auto`): enough for M5, and for M3 without `--slowcpu`.

## Limits

- The mock serves HTTP/1.1, where a browser opens 6 connections per host. The test Firefox raises that limit, and
  `run-anybrowser.mjs --h2` puts HTTP/2 in front of the mock for its own Chrome, as vendor APIs serve HTTP/2. In an
  everyday browser 6 rays stream at a time.
- Efficiency cores stand in for a slower machine. On them the profiler samples sparsely and timers coalesce: trust the
  LongTask markers over the probe stalls.
- A covered or minimized window is hidden: its timers run once a second, so the stall probe reads 950 ms gaps, the
  frame rate drops, and deferred updates slow down. The fill and cycle lines count the hidden samples; page response
  time and the LongTask markers stay valid, but a hidden run does less work than a visible one. The Chrome of
  `run-anybrowser.mjs` is started not to throttle a covered window; an everyday browser does.
- The app is single-instance per browser and origin. In an everyday browser, a tab still open on the proxy's origin
  makes the next run's tab show `Transfer Here`, which the driver clicks. Every `run-anybrowser.mjs` run leaves the app
  for a done page when it ends.
- `longtasks.sh` takes minutes on a profile of hundreds of MB.
- `trace-patch.mjs` is anchored on source lines: when one has moved, it stops, names it and changes nothing.
- Answers are synthetic markdown; real reports can parse slower (math, long tables).
- The hosted build (`dev`) needs its database to start, so it does not run here.
- `serve.sh <port> <ref>` leaves a build tree: `git worktree list` shows it, `git worktree remove` drops it.
