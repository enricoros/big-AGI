# Firefox perf: results

What the tools of this folder measured (how to run them: `README.md`). Measured 2026-12-05 on Apple Silicon, Firefox
160, Chrome 158, Safari 27.2; one run per cell, so a small difference is not a finding. Page response and task wait
are median / p90 / max.

## The pacer against a decimator per stream

Full markdown forced (`--adaptive off`), Firefox. Columns: page response; first reply on screen when the cycle ends;
frame rate; timer stalls.

| Scenario | Decimator | Pacer |
|---|---|---|
| M5 with 6 rays | 7 / 143 / 347 ms; 110 KB; 40.5 fps; 86, 19.9 s in all | 2 / 40 / 64 ms; 105 KB; 51.7 fps; none |
| M5 with 6 rays and `--batch 20` | 19 / 174 / 476 ms; 136 KB; 33.2 fps; 205, 55.3 s in all | 2 / 48 / 94 ms; 137 KB; 49.5 fps; none |
| The same with `--slowcpu` | 256 / 525 / 983 ms; 71 KB; 14.7 fps; 183, 148.8 s in all | 8 / 219 / 399 ms; 137 KB; 35.9 fps; 209, 60.3 s in all |
| `--rays 100 --textKB 200 --restart 48 --batch 20 --watch 240` | 129 / 312 / 562 ms; 115 KB; 14.4 fps; 75, 181.6 s in all, the worst 8.7 s | 29 / 113 / 214 ms; 161 KB; 36.0 fps; 136, 24.9 s in all, the worst 0.24 s |

A complete reply of 150 KB shows as about 137 KB of rendered text, one of 200 KB as about 183 KB; an idle client
receives the 200 KB from the mock in 241 s.

Chrome, M5 with 6 rays and `--batch 20` (`run-anybrowser.mjs --h2`): task wait 0 / 88 / 343 ms, 37.5 fps, 119 stalls
(27.7 s in all) with the decimator; 0 / 14 / 89 ms, 49.2 fps, no stall with the pacer.

M4 (always lite, the scenario of #1255 as reported) is level: 2 / 7 / 88 ms against 5 / 11 / 37 ms.

One chat reply with the window minimized (the test Firefox, by a script not in this folder): it goes from 0.2 to 20.0 KB
in 20 s with the pacer, 19.6 KB with the decimator, and completes.

## When a zone goes lite

At the default adaptive rendering, on traced builds (`trace-patch.mjs`). Columns: the reply size at which the zone
goes lite; updates with text per stream per second; the page (page response in Firefox, task wait elsewhere).

| Streaming | Browser | Decimator | Pacer |
|---|---|---|---|
| One chat reply, grown to 300 KB | Firefox | 57 KB; 12; 2 / 4 / 30 ms | 52 KB; 12; 2 / 5 / 27 ms |
| 6 of 24 rays | Firefox | 43 KB; 2.5; 2 / 22 / 170 ms, 58 fps | 47 KB; 10.3; 2 / 7 / 40 ms, 60 fps |
| 6 of 24 rays | Chrome | 54 KB; 2.4; 0 / 1 / 130 ms, 53 fps | 66 KB; 6.6; 0 / 19 / 257 ms, 55 fps |
| 6 of 24 rays | Safari | 56 KB; 2.5; 0 / 36 / 505 ms, 45 fps | 40 KB; 2.7; 1 / 26 / 715 ms, 41 fps |
| 16 rays of 40 KB, all streaming | Firefox | 15 KB; 2.6; 2 / 23 / 67 ms | 20 KB; 4.8; 2 / 37 / 45 ms |
| 16 rays of 40 KB, all streaming | Chrome | 18 KB; 2.8; 0 / 0 / 4 ms | 25 KB; 4.7; 0 / 1 / 7 ms |
| 48 of 100 rays of 200 KB | Chrome | 16 KB; 1.3; 122 / 189 / 514 ms, 13 fps | 17 KB; 0.7; 1 / 35 / 96 ms, 52 fps |

The single reply arrives a chunk every 80 ms: 12 updates per second is the stream's own rate. The rows of 16 rays, of
100 rays and of Safari ran with the zone's parse threshold at 16.7 ms, not 22 ms: they went lite on the pacer's signal,
which does not use it.

## The pace: 20 against 15 updates per second

The pace of a stream on its own, on desktop. Measured 2026-12-08 on traced builds; every other number here was measured
at 15. Default adaptive rendering, Firefox. Columns: updates with text per stream per second until the zone goes lite;
the reply size at which it does; page response; frame rate. No timer stall in any run.

| Streaming | 15 | 20 |
|---|---|---|
| 1 of 24 rays | 14.4; 52 KB; 1 / 4 / 19 ms; 59.4 fps | 19.1; 54 KB; 2 / 5 / 14 ms; 59.5 fps |
| 6 of 24 rays | 10.0 to 10.2; 34 KB; 1 / 7 / 13 ms; 59.9 fps | 11.0 to 11.3; 41 KB; 1 / 6 / 16 ms; 59.9 fps |

The 6 rays go lite on the pacer's signal (parses of 5 ms median, 12 ms p90): at 34 and 47 KB in two runs at 15, so 41 KB
at 20 is not a difference.

Full markdown forced, 6 of 24 rays with `--batch 20`, Chrome (`run-anybrowser.mjs --h2`): the cost of the updates sets
the rate, 2.5 to 3.4 per stream per second at either pace. Task wait 0 / 20 / 88 ms and 48.8 fps at 15, 0 / 18 / 97 ms
and 48.5 fps at 20.

## What a turn costs, by engine

A per-turn log, 6 of 24 rays. An update and its render take 1 ms (median) and 4 ms (p90) in Chrome and in Safari. The
message that ends the turn then comes at once in Chrome (0.0 / 0.8 ms), and after 0.0 / 44 to 46 ms in Safari. Safari
runs 18 turns per second in all, lite or not; Chrome 41 to 47. Safari's timers are 128 to 138 ms late (median) on this
page with either build.

## Fills and final renders

- Fill of 24 rays of 150 KB: 6.2 to 6.5 s; of 100 rays of 200 KB: 26.2 to 26.7 s. Without the primer of the lazy
  markdown renderer: 7.0 to 9.1 s and 38.6 to 38.7 s, with one reply parsed 102 times at 100 rays
- Fill of 100 rays: 100 final updates in 24 s, 235 ms apart (median), each with a parse of 114 ms (median) of a 200 KB
  reply; 19 texts parsed more than once (31 parses, 3.0 s in all)
- M2 by `ab.sh`: the longest task of the fill is 0.33 to 0.42 s, and the worst timer stall 7.9 to 9.1 s. The stall of a
  burst fill is a timer that does not get to run between tasks, not one long task
- A final render of 150 KB is a parse of 0.3 to 0.7 s on the efficiency cores (M3)

## Not addressed

The return to a chat that holds a finished Beam (M1, replies of 160 KB): every large block is parsed again when it
mounts, in one task. Longest task of the return, two trips per run, measured 2026-12-08:

| Rays | Performance cores | Efficiency cores (`--slowcpu`) |
|---|---|---|
| 24 | 3.8 s | 15.8 to 19.0 s |
| 50, over the app's maximum of 24 | 7.8 to 8.0 s | 34.4 to 44.2 s |

The efficiency cores are shared with the rest of the machine: 24 rays took 11.4 to 13.8 s there on 2026-11-27. Opening
the chat of 30 MB on the way out: 2.5 to 2.9 s, and 8.7 to 13.5 s on the efficiency cores.

A parse cache with one full rendering per task measured 2.7 to 3.3 s at 24 rays on the efficiency cores (2026-11-27) and
was not taken: about 24 bytes of heap per cached source character, and large blocks show unformatted for a frame.

## The scenario of #1255

M4, 6 rays of a finished Beam regenerated with dozens of search steps each, went idle when the step chips, tool parts
and hosted files were memoized: page response 82 / 111 / 166 ms before, 4 / 11 / 92 ms after; components rendered per
commit at 44 steps, about 1,000 before and 58 after (measured 2026-11-27). No build showed the slow-script bar here.
