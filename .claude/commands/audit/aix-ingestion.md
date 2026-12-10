---
description: Periodic audit - re-measure AIX ingestion loss across vendors from scratch, compare with the checklist, then reduce it
argument-hint: optional scope (checklist sections or vendors; all when empty)
---

A periodic audit: a long session of many agents, run every few months, due date in the checklist header. Re-measure, from scratch, where AIX loses or transforms vendor output, and what that breaks on the next turn. The rule and the open rows are in `kb/modules/AIX-ingestion.md`: read its first 15 lines. "Then" is that checklist on `main` when the run starts: its rows carry the last counts, its header the size of past runs. Measurement only: no product code changes.

Scope: $ARGUMENTS

## Phases

1. **Audit**, code reading, no requests. Three agents on `main`: server (parsers, transmitter), client (reassembler, store, edits), request (converter, adapters, the history policy the app applies before a send). Each lists every place that merges, splits, reorders, drops, rewrites or synthesizes a vendor unit before reading the checklist, then reconciles: rows that still hold, rows the code no longer has, places with no row.
2. **Probe**, one agent per group, at the commit under test: evidence for each row and each audit finding, at a named level, with a verdict against "then".
3. **Offline sweep**: every recording under `tools/develop/aix-protocol-lab/captures/` through today's code: stored text equal to the vendor's, replayed blocks equal to the vendor's turn, parse failures.
4. **Verify** every claim that moves a row (fixed, worse, contradicted, new): rerun it, or hand a second agent the evidence, not the conclusion.
5. **Output**, below.

## Groups

Derive them from the checklist's sections, adding vendors and wires that appeared since the last run. The 2026-10-15 run used eight:
- Anthropic text, thinking, citations (also the DeepSeek Messages wire)
- Anthropic hosted tools, non-streaming, pause, files
- OpenAI Responses
- Other Responses vendors: xAI, Meta AI, Sakana, OpenRouter if it runs on Responses
- Gemini: generateContent and Interactions
- Chat Completions reasoning and citations: OpenRouter, DeepSeek, Mistral, Perplexity, Z.ai, Moonshot, Alibaba, MiniMax
- Chat Completions tool calls (parallel, cut, ids) and Bedrock (Converse, Anthropic-on-Bedrock)
- Client reassembly and store, mostly offline: reload repair, edits, highlights, duplication, the history policy

Each group's brief: its rows, the question that would prove or refute each, the vendors with keys (`cut -d= -f1 .env.api-keys`).

## Rules for every agent

- Own worktree at the commit under test (`git worktree add --detach`), `node_modules` and `.env.api-keys` symlinked from the main checkout. Never touch the main checkout; never commit, stage, stash or push; remove the worktree at the end.
- Product code is read-only. Test tooling is the agent's to extend in its worktree: lab flavors for vendors the lab lacks (dialects in `src/modules/llms/server/openai/openai.access.ts`, Bedrock in `src/modules/llms/server/bedrock/`), scripts named `zz-*.ts`. List them in the report.
- Keys by name only: never print, log or report a key or any part of one.
- Generic, benign prompts: no person, company or project names, no project URLs. Several lab scenarios name the owner: read a scenario's prompt before sending it, else compose the prompt and send it with `captureRequest`. Refusals from synthetic fixtures only.
- Budget: 60 live requests per group, hard cap 120, modest output limits. Stop a cell after the same error twice and quote the vendor's error, minus secrets.
- Current models, from `src/modules/llms/server/**/*.models.ts`; name the model behind each count. Aim for the last run's n; a smaller n is fine if stated.
- Measure, do not infer: anything not measured is NOT RE-MEASURED, with the reason.
- Outputs in the session scratchpad, one folder per group. Name at most 3 recordings worth keeping; those move to `tools/develop/aix-protocol-lab/captures/<yyyymmdd>/` (gitignored).
- Probe agents can run on a cheaper model; verification and output stay on the session's model.

## Harness

The AIX Protocol Lab, `tools/develop/aix-protocol-lab/`: read its README and the headers of `lab.ts`, `engine.ts`, `chain.ts`, `scenarios.ts`, `access.ts`. It runs the production path with only the network live: `captureRequest` (a composed request, recorded), `replayRun` (recorded bytes through today's parser), `reassembleRun` (particles to stored fragments), `buildNextTurn` (the next request, by the production converter and adapter), `compareTurns` (block by block against the vendor's own turn: exact, changed, dropped, added), `verbatimBody` (the control: the vendor's turn sent back as received), `liveVerdict`. `chain <flavor> <scenario> --live` sends turn 2 three ways: as the app rebuilds it, with reasoning stripped, verbatim.

Earlier runs' briefs and scripts, where still on disk: `tools/develop/aix-protocol-lab/captures/*/panel/` (gitignored), including lab extensions for xAI, Sakana, Bedrock and Chat Completions vendors. Reference only: check them against today's code before reuse.

Reproduce the app where it matters: the persist round trip (`JSON.parse(JSON.stringify(message))`, then the load repair in `src/common/stores/chat/chats.converters.ts`), and the history policy applied before each send (follow `_handleExecute` in `src/apps/chat/editors/`).

## Levels

Name the level of each piece of evidence:
- L0 offline: a real or hand-edited recording through today's parser and reassembler
- L1 one live turn, streaming, plus the non-streaming twin
- L2 two turns: the `chain` fidelity table and the live verdict
- L3 a tool loop, 3 or more iterations
- L4 persist round trip and history policy before the rebuild
- L5 behavior: the next turn re-runs tools, disowns its earlier calls or citations, repeats text, answers wrong

Name the layer where each divergence first appears: wire to particles (parser, transmitter), particles to fragments (reassembler), fragments to request (converter, adapter), storage.

## Group report

1. One line per row: `ID | then: measure, count | now: measure, count, model | verdict | note`. Verdicts: FIXED, IMPROVED, SAME, WORSE, CHANGED, NOT RE-MEASURED. Priority by the checklist header's definitions.
2. Rows whose text the measurements contradict: ID, what it says, what was measured.
3. New conflicts with the rule, at most 5, each with the request that shows it.
4. Live requests made, and what could not run.

## Output

1. Then-vs-now, split Anthropic / Non-Anthropic, each ranked by damage, moved rows first. Publish it as a private page.
2. The checklist update as one commit on a branch, for the owner to pick: rows deleted, narrowed or re-counted, new rows, the header line with the date and the request counts, the order of work re-ranked, the next due date a few months out.

## Reduce

The output opens the work. Fixes start when the owner asks:
1. Rank the open rows by return: reach, damage when hit, size of the fix, risk. Rows that wait for a design stay out of the order.
2. Fix on a scratch branch off `main`, one commit per fix; the owner picks onto `main`.
3. Measure each fix before and after, on the same recordings and requests; say what was not checked in the app.
4. Keep only tests that drive real code through a hard edge case.
5. Delete or narrow the fixed rows; gaps found while fixing become rows.
