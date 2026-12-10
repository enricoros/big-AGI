---
description: Monthly audit - sync the AIX vendor API adapters with upstream: run the /aix:sync-* commands across vendors, verify and rank every finding, prepare reviewed fixes on a branch, and check the whole branch before the owner's review
argument-hint: "<survey | patches | check> [vendors, e.g. anthropic openai gemini] [focus]"
---

Monthly API sync: **$ARGUMENTS**. Three stages, each ends with documents the owner reads before the next one starts. No argument means `survey` over Anthropic, OpenAI and Gemini; xAI and OpenRouter join when named.

How the owner asked for this the first time, in short: sync, prioritize, sync again and fix.

## Hard rules

- **Read-only until `patches`**: no edits to the checkout, no commits, no pushes at any stage. Documents go to `kb/workspace/<date>-api-sync-*.md` (untracked).
- **Verify before ranking**. A finding counts once someone opened the cited code and the vendor's page, or ran a probe. Unverified findings are listed apart, never ranked.
- **Probe the live API where it is cheap** (`.env.api-keys`): a few cents are fine. Print response shapes, never key values. No agent or long-running endpoints (Deep Research and similar cannot be cancelled).
- **Scope**: the APIs each `/aix:sync-*` command names. Gemini 2.x-only gaps are out of scope.
- **Fixes**: the smallest change at the wire site, in the file's existing style; schemas tolerate what vendors add (unknown values degrade, they do not fail the event). Product calls (a new default, a behavior users see) are listed for the owner, not made.
- **Model definitions are a separate pass** (`/llms:update-models-*`): report catalog gaps, do not fix them here. Comments in model files carry facts that set a field or a dated action, no check dates.
- **Fixes fit every line rebased on `main`** (CLAUDE.md, Branches): each lands there with no follow-up commit. Prove it, do not assume it.

## Sources

- One command per vendor: `/aix:sync-anthropic-api`, `/aix:sync-openai-apis`, `/aix:sync-gemini-api`, `/aix:sync-xai-api`, `/aix:sync-openrouter-api`. Each takes a focus as its argument.
- Spec snapshots in `src/modules/aix/server/dispatch/wiretypes/_upstream/`, refreshed by `sync.sh` there: check each file came back as markdown before committing it.
- Recorded streams in `tools/data/aix-replay/`, driven by `chatGenerate.replay.test.ts`: where a recorded stream shows the defect, the fix adds it as a replay case.
- The previous run's document for what was left open and for dated upstream removals.

## survey

This stage runs a workflow of about 35 agents (the last run: 36 agents, 8M tokens, 1 hour): state the size and get a yes first. Workflow results run to 250-500 KB: read them with a small node script over the task output JSON.

1. Per vendor, run its sync command once per focus: the changelog since the last sync, the request side, the response and stream side, a live probe, and one run per secondary API (Chat Completions, Interactions).
2. One consolidator per vendor: dedupe, open every cited code site, rank.
3. One verifier per finding of medium severity or above, at most nine per vendor, each writing a short dossier: what the vendor does, what we do, the evidence, the smallest fix. The last run went 171 raw findings to 96 consolidated to 19 verified, with 16 corrected on the way.
4. Write `kb/workspace/<date>-api-sync-index.md`: verified findings ordered by user impact, per vendor; verified but not fixed, with the reason (a decision or the size); dated upstream removals; catalog gaps for the model passes.

## patches

Needs the owner's go on the index. Branch `main-api-sync` off the current `opensource/main`, for a commit-by-commit review. About 40 agents for 19 fixes in the last run. It took 50 minutes and 4.4M tokens; reviewers repaired 4 of the 19.

- Lanes by file ownership, disjoint: two fixes that share a schema block run in sequence in one lane. An implementer gets a binding brief with the decision already made, runs a focused sync on that feature and writes the smallest fix. A fresh reviewer repairs, validates and commits by explicit path.
- `llms.defs.versions.ts` is generated and shared by every vendor: one lane regenerates it (`node tools/develop/gen-llms-defs/generate-llms-defs.mjs`, `--check` to test). Comment-only edits to model files do not change it.
- Lanes do not edit the KB, except a page a lane owns: they report the follow-up and one sweep applies them at the end.
- One concern per commit, grouped by vendor, review fixes folded into their commit, KB with its code, subjects `AIX: Vendor: terse imperative`.
- Verify every commit: `tsc` per commit, lint on changed files, tests with the worktree as cwd (`--tsconfig tsconfig.json`).
- Agents call `node_modules/.bin/tsc --noEmit -p tsconfig.json` (about 13 s) and `node_modules/.bin/eslint <files>` directly: `npm run tscheck` runs `npm install` first.
- `opensource/main` moves during a run: keep lanes on their start commit, rebase once at the end, verify again.
- Write `kb/workspace/<date>-api-sync-patches.md`: per commit what it does, evidence, risk, what to check; calls made without the owner; what is not in the branch. During the review, fold each ruling into its origin commit and re-verify.

## check

- **Before the review**: three read-only passes over the whole branch: correctness across fixes; the other dialects that share a parser or schema, and line fit; minimality.
- **Line fit**: replay each line rebased on `main` onto the branch, from a local copy (`git replay --ref-action=print --onto <branch> <merge-base>..<copy>`); name every stop and its resolution.
- **After the owner rebases such a line**: its tree must equal its previous tree plus the branch's changes, except at the named stops; then every `tsc` project of that line's `tscheck` script, `eslint .` and tests, on that line's own package set installed inside the scratch worktree.
- **After the push**: where the repository keeps a schedule of recurring work, move this run to its next date and file the dated upstream removals.

## Boundaries

Never push; never commit on `main` or on a line rebased on it. Never stop or restart the owner's dev servers; use another port. Clean up worktrees, temp branches and servers at the end. Enabling a vendor feature that changes cost or behavior for users is the owner's call.
