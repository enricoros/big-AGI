#!/bin/zsh
# Long main-thread tasks of the app's content process, per run.mjs phase: the measure behind Firefox's slow-script bar
# (one task running script for 10 s). Needs profiler-cli and jq.
#   zsh tools/develop/firefox-perf/longtasks.sh <profile.json> [minMs=200] [origin=127.0.0.1]
PROFILE=$1; MIN=${2:-200}; ORIGIN=${3:-127.0.0.1}; SID=longtasks$$
profiler-cli load "$PROFILE" --session $SID >/dev/null 2>&1 || { echo "profiler-cli could not load $PROFILE"; exit 1; }
THREAD=$(profiler-cli profile info --session $SID --json 2>/dev/null | jq -r --arg o "$ORIGIN" '[.processes[] | select(.name | test($o)) | .threads[] | select(.name == "GeckoMain") | .threadHandle][0]')
profiler-cli thread select $THREAD --session $SID >/dev/null
{
  profiler-cli thread markers --session $SID --search 'phase:' --list --limit 0 --json 2>/dev/null \
    | jq -r '.flatMarkers[]? | select(.name == "UserTiming" and (.data.name | startswith("phase:"))) | "\(.start) PHASE \(.data.name)"'
  profiler-cli thread markers --session $SID --search LongTask --min-duration $MIN --list --limit 0 --json 2>/dev/null \
    | jq -r '.flatMarkers[]? | select(.name == "LongTask") | "\(.start) task \(.duration)"'
} | sort -n | awk -v min=$MIN '
  function flush() { if (phase != "" && (n || phase != "(before)")) printf "%-26s longest %6.0f ms  (%d tasks >= %d ms, %6.0f ms total)\n", phase, longest, n, min, total }
  BEGIN { phase = "(before)" }
  /PHASE/ { flush(); phase = $3; longest = 0; n = 0; total = 0; next }
  { n++; total += $3; if ($3 > longest) longest = $3 }
  END { flush() }'
profiler-cli stop $SID >/dev/null 2>&1
