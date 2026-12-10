#!/bin/zsh
# Long main-thread tasks of the app's content process, per run.mjs phase, from a profile (run.mjs --profile): the measure
# behind Firefox's slow-script bar, which shows when one task keeps running script for 10 s. Needs profiler-cli and jq.
#   zsh tools/develop/firefox-perf/longtasks.sh <profile.json> [minMs=200] [origin=127.0.0.1]
# Prints one line per phase: the longest task, and the count and total time of the tasks of at least minMs.
#
# A profile of hundreds of MB takes minutes. profiler-cli gives up on a query after 30 s while its daemon is still
# indexing the profile, and the daemon goes on: the first query is asked again until it answers, for up to 10 minutes.
PROFILE=${1:?profile.json}; MIN=${2:-200}; ORIGIN=${3:-127.0.0.1}; SID=longtasks$$
export PROFILER_CLI_LOAD_TIMEOUT_MS=600000 # the default, 60 s, is short of a large profile
profiler-cli load "$PROFILE" --session $SID >/dev/null || { echo "longtasks.sh: profiler-cli could not load $PROFILE"; exit 1; }
trap 'profiler-cli stop $SID >/dev/null 2>&1' EXIT
INFO=""
for attempt in {1..20}; do
  INFO=$(profiler-cli profile info --session $SID --json 2>/dev/null)
  echo "$INFO" | jq -e . >/dev/null 2>&1 && break
  INFO=""
done
[ -n "$INFO" ] || { echo "longtasks.sh: the profile did not answer in 10 minutes"; exit 1; }
THREAD=$(echo "$INFO" | jq -r --arg o "$ORIGIN" '[.processes[] | select(.name | test($o)) | .threads[] | select(.name == "GeckoMain") | .threadHandle][0]')
[ "$THREAD" != null ] || { echo "longtasks.sh: no main thread of a $ORIGIN page in this profile"; exit 1; }
profiler-cli thread select $THREAD --session $SID >/dev/null || { echo "longtasks.sh: could not select thread $THREAD"; exit 1; }
{
  profiler-cli thread markers --session $SID --search 'phase:' --list --limit 0 --json \
    | jq -r '.flatMarkers[]? | select(.name == "UserTiming" and (.data.name | startswith("phase:"))) | "\(.start) PHASE \(.data.name)"'
  profiler-cli thread markers --session $SID --search LongTask --min-duration $MIN --list --limit 0 --json \
    | jq -r '.flatMarkers[]? | select(.name == "LongTask") | "\(.start) task \(.duration)"'
} | sort -n | awk -v min=$MIN '
  function flush() { if (phase != "" && (n || phase != "(before)")) printf "%-26s longest %6.0f ms  (%d tasks >= %d ms, %6.0f ms total)\n", phase, longest, n, min, total }
  BEGIN { phase = "(before)" }
  /PHASE/ { flush(); phase = $3; longest = 0; n = 0; total = 0; next }
  { n++; total += $3; if ($3 > longest) longest = $3 }
  END { flush() }'
