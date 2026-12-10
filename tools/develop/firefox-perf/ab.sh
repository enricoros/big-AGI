#!/bin/zsh
# One scenario on two served builds, one after the other: run.mjs --profile with the same arguments on each, then
# longtasks.sh on each profile. Needs service.mjs running and both builds served (serve.sh).
#   zsh tools/develop/firefox-perf/ab.sh <name> <baseUrl> <fixUrl> [run.mjs arguments...]
# Prints, per build: the run's phase lines (fill, cycles, navigation, renders) and the long tasks per phase.
# Keeps each run's files in $TMPDIR/firefox-perf/<name>-base and <name>-fix, replacing those of an earlier <name>.
NAME=${1:?name}; BASE=${2:?base url}; FIX=${3:?fix url}; shift 3
HERE=${0:A:h}; OUT=${TMPDIR:-/tmp}/firefox-perf
for side in base fix; do
  url=$BASE; [ $side = fix ] && url=$FIX
  dir=$OUT/$NAME-$side; rm -rf $dir
  node $HERE/run.mjs --out $dir --app $url --profile "$@" > /dev/null 2>&1
  echo "=== $NAME [$side] $url -> $dir"
  grep -E "ERROR|fill done|after fill|cycle [0-9]+ done|renders:|why \(|navigate [0-9]+ |resize to|merges x|trace:" $dir/run.log | sed -E 's/\[ *[0-9.]+s\] //; s/,"maxFrame.*//' | cut -c1-330
  zsh $HERE/longtasks.sh $dir/profile.json 200
done
