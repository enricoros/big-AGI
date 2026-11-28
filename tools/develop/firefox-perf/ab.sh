#!/bin/zsh
# One scenario against two served builds (serve.sh), same harness and arguments; prints each side's run log lines and long
# tasks per phase. Needs service.mjs running.
#   zsh tools/develop/firefox-perf/ab.sh <name> <baseUrl> <fixUrl> [run.mjs args...]
NAME=$1; BASE=$2; FIX=$3; shift 3
HERE=${0:A:h}; OUT=${TMPDIR:-/tmp}/firefox-perf
for side in base fix; do
  url=$BASE; [ $side = fix ] && url=$FIX
  dir=$OUT/$NAME-$side; rm -rf $dir
  node $HERE/run.mjs --out $dir --app $url --profile "$@" > /dev/null 2>&1
  echo "=== $NAME [$side] $url"
  grep -E "ERROR|fill done|after fill|cycle [0-9]+ done|renders:|why \(|navigate [0-9]+ |resize to|merges x" $dir/run.log | sed -E 's/\[ *[0-9.]+s\] //; s/,"maxFrame.*//' | cut -c1-330
  zsh $HERE/longtasks.sh $dir/profile.json 200
done
