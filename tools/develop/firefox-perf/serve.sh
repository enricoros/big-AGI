#!/bin/zsh
# Builds a tree for production with readable function names (--no-mangling), and serves it on 127.0.0.1:<port> until
# stopped (Ctrl+C).
#   zsh tools/develop/firefox-perf/serve.sh <port>                  the working tree, built into dist/ (gitignored)
#   zsh tools/develop/firefox-perf/serve.sh <port> <git-ref>        that commit, in a build tree
#   zsh tools/develop/firefox-perf/serve.sh <port> <git-ref> trace  that commit with trace-patch.mjs applied, in a build
#                                                                   tree of its own
# Prints the commit it serves, then the Next.js build and server output.
#
# A build tree is a detached worktree under $TMPDIR, named firefox-perf-<ref>. It is reused: every call moves it to the
# commit the ref names now and discards what the last build or patch changed in it, so never work in one. `npm ci` runs
# when the tree is new, or when its package-lock.json changed. `git worktree list` shows the trees, `git worktree remove`
# drops one.
# The working tree's .env* files are neutralized: every variable they name is set empty, which Next.js does not override,
# so a local build uploads no source maps and sends no analytics. A build tree has no .env* files.
set -e
PORT=${1:?port}; REF=$2; TRACE=$3
HERE=${0:A:h}
REPO=$(git rev-parse --show-toplevel)
export NEXT_TELEMETRY_DISABLED=1 NO_LINT_BUILD=1 AGI_DIST_DIR=dist
if [ -z "$REF" ]; then
  TREE=$REPO
  for f in $REPO/.env(N) $REPO/.env.*(N); do
    for name in $(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$f" | sed -E 's/=.*//'); do export "$name="; done
  done
else
  [ -z "$TRACE" ] || [ "$TRACE" = trace ] || { echo "serve.sh: the third argument is 'trace' or nothing"; exit 1; }
  COMMIT=$(git -C $REPO rev-parse --verify --quiet "$REF^{commit}") || { echo "serve.sh: no commit named $REF"; exit 1; }
  TREE=${${TMPDIR:-/tmp}:A}/firefox-perf-$(echo $REF | tr '/' '-')${TRACE:+-trace} # real path: npm ci fails under a symlinked /var
  if [ -d $TREE ]; then
    LOCK=$(git -C $TREE rev-parse HEAD:package-lock.json)
    git -C $TREE checkout --quiet --force --detach $COMMIT
    [ "$LOCK" = "$(git -C $TREE rev-parse HEAD:package-lock.json)" ] || npm --prefix $TREE ci --no-audit --no-fund
  else
    git -C $REPO worktree add --detach $TREE $COMMIT
    npm --prefix $TREE ci --no-audit --no-fund
  fi
  [ -z "$TRACE" ] || node $HERE/trace-patch.mjs $TREE
fi
echo "serve.sh: $(git -C $TREE log -1 --format='%h %s')${REF:+ ($REF${TRACE:+, traced})} -> http://127.0.0.1:$PORT"
cd $TREE # next.config.ts resolves its imports (the env schema) and runs git against the working directory, not the tree
$TREE/node_modules/.bin/next build $TREE --no-mangling
[ -z "$REF" ] && git -C $REPO checkout -- next-env.d.ts # the build points it at dist/
exec $TREE/node_modules/.bin/next start $TREE -p $PORT -H 127.0.0.1
