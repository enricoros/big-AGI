#!/bin/zsh
# Build a tree for production with readable function names (--no-mangling), and serve it on 127.0.0.1:<port>.
#   zsh tools/develop/firefox-perf/serve.sh <port>            the working tree, built into dist/ (gitignored)
#   zsh tools/develop/firefox-perf/serve.sh <port> <git-ref>  a detached worktree under $TMPDIR, for a baseline
# The working tree's .env* files are neutralized: every variable they name is set empty, which Next.js does not override,
# so a local build uploads no source maps and sends no analytics. A worktree has no .env* files.
set -e
PORT=${1:?port}; REF=$2
REPO=$(git rev-parse --show-toplevel)
export NEXT_TELEMETRY_DISABLED=1 NO_LINT_BUILD=1 AGI_DIST_DIR=dist
if [ -z "$REF" ]; then
  TREE=$REPO
  for f in $REPO/.env(N) $REPO/.env.*(N); do
    for name in $(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$f" | sed -E 's/=.*//'); do export "$name="; done
  done
else
  TREE=${${TMPDIR:-/tmp}:A}/firefox-perf-$(echo $REF | tr '/' '-') # real path: npm ci fails under a symlinked /var
  [ -d $TREE ] || { git -C $REPO worktree add --detach $TREE $REF; npm --prefix $TREE ci --no-audit --no-fund; }
fi
$TREE/node_modules/.bin/next build $TREE --no-mangling
[ -z "$REF" ] && git -C $REPO checkout -- next-env.d.ts # the build points it at dist/
exec $TREE/node_modules/.bin/next start $TREE -p $PORT -H 127.0.0.1
