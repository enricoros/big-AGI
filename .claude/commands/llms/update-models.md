---
description: Update LLM models - one vendor ("update anthropic models"), every vendor ("update all models"), one family everywhere it is served ("update deepseek across all vendors"), or a full re-test of a vendor ("audit xai models"). Use when a vendor ships, reprices or retires models
argument-hint: "<vendor | all | family across vendors | model id | audit vendor>"
---

# Update models: $ARGUMENTS

The goal: every model offers what it really does today, at its real price, everywhere the app shows it, and nothing new upstream goes unnoticed. The notes below are what has worked and what has been missed, not a limit. Vendors change: look for what is not written here. What this file should say differently goes in the report: the owner edits it.

## Scope

- **One vendor**: its model file, then everything that follows from it. On other hosts that means the copies of a fact that changed; what a host itself lacks is listed for a family run.
- **All**: read every vendor upstream (step 1), then work where something changed, first-party vendors before hosts. Subagents per vendor are fine; what crosses vendors stays with you.
- **A family across vendors**: its own vendor first, then every file that names it. Each host has its own id, price, context, levels and limits for the same weights.

A run is incremental: step 1 compares upstream with our rows, and only what differs is tested and changed. A row that agrees with the listing and the pages is left alone, without a call. **Audit** re-tests every row of a vendor; it costs several times more, so it runs only when asked for.

Model files are the `*.models.ts` under `src/modules/llms/server/`.

## Vendor blocks

Each model file opens with two tagged comments, the home of what is peculiar to that vendor. Read them first, and correct them in the same commit as the models:

```bash
sed -n '/<upkeep>/,/<\/upkeep>/p;/<lineup>/,/<\/lineup>/p' <file>
```

```ts
/* <lineup>
 * Flagship    4.7 -> 5 -> 5.1 -> 5.2 -> 5.3 -> 5.4
 * Flash       5.3 Flash                       paid, reads images
 * Free        4.5 Flash -> 4.7 Flash
 * Gone        GLM-OCR, which answers on /layout_parsing only
 *
 * GLM-5.3     thinks always, by level; takes temperature and ignores it
 * GLM-5.2     the last that can turn thinking off
 * </lineup> */

/* <upkeep>
 * sources    docs.z.ai/openapi.json for enums and ranges, guides/overview/pricing.md for rates. The release notes lag
 * keys       ZAI_API_KEY
 * list       ids and dates only, without the free models. An id can be listed before its API opens
 * alive      1 token. 1211 is an unknown id; 1113 and 1305 mean that the model exists
 * probe      unknown fields pass, so acceptance means little. tool_choice 'required' holds on 5.3 only
 * followers  OpenRouter (llmOrtZaiLookup); Auto picks; the thinking map in openai.chatCompletions.ts
 * </upkeep> */
```

`<lineup>` has one line per role, oldest to newest, across renames. Who succeeds whom is the vendor's own upgrade advice, and the roles are the lines of `llm.price-history.ts` where `../website` exists. Every visible model is on it, and `Gone` names the families that left and who still serves them. Below, what each generation introduced, or what makes it odd. `<upkeep>` is what the next run needs and could not guess, in this layout, with the labels the vendor calls for.

About 40 lines for both, no check dates. A vendor without blocks gets them on its first run, from its file header and comments. A host that curates no rows has `<upkeep>` only, and a file with nothing that a run could not guess has neither.

## 1. See what is happening upstream

Read it raw and whole, never through our code: our parsers and types drop what they do not know, and that is the interesting part.

- **The listing**, straight from the API: every field of every model, not only the ids. Compare the ids and each field with our rows, and the field names with our source: a field we have never named is often a feature before its announcement. One call covers every model, so this comes first.
- **The schema**: OpenAPI, discovery document, SDK types, whatever the vendor publishes, as a diff since the last run. Snapshots and their `sync.sh` are in `src/modules/aix/server/dispatch/wiretypes/_upstream/`.
- **Errors**: one nonsense value often prints every valid one, and an unknown field shows whether the API checks at all.
- **Responses**: which model answered, new events, new usage fields. A usage field we do not read can be money.
- **Pages**: changelog, prices, deprecations. They lag and they are wrong at times; a price or a date comes from them all the same. Compare which models each price and tier table names with what our rows offer: where the listing is bare, the tables are the diff.
- **Our own file**: dates that have passed, such as promotional prices, shutdowns and TODOs.

## 2. Ablate

What does the model really do with each parameter, alone and combined? Find out with direct API calls, keys from `.env.api-keys`, never echoed. A request through our adapters shows what the app sends, not what the model takes.

- Test what step 1 points at. A new model in full: start with what our code has never heard of, then everything its siblings take. An existing model only for the field, table entry or passed date that differs from its row. The others get no call, unless the vendor's `list` note says that its listing lies about them, or this is an audit.
- Mind the bill. Orchestrators, agents and long outputs can cost dollars a call, and a prepaid key runs dry: estimate before a hard prompt, and stay within a few dollars a vendor unless told otherwise.
- Surprises are in combinations: reasoning, sampling, functions, hosted tools, structured output, a second turn with a tool result. Follow them where they lead.
- **Accepted is not honored.** Send a nonsense value as the control, then compare reasoning tokens, prompt tokens and length with a request that leaves the parameter out, a few runs each, on a prompt hard enough to need the parameter. Values that behave alike are one value.
- Repeat on each host that serves the model. An id that its vendor now answers with another model can still be the original elsewhere, with other limits and parameters.
- Nothing that cannot be cancelled, such as Deep Research and agents, and one request per image or video model.

Put the matrix in the report. A row in our table gets what is honored.

`tools/develop/llm-parameter-sweep` records the values the app already knows, for `/llms:verify-parameters`. `chain` in `tools/develop/aix-protocol-lab` runs two turns through our adapters. Use them to check the app, not to explore the model.

## 3. Write the model file

- Work through the file to its last line. Commented-out code goes, and what several rows repeat becomes one preset, with the listing unchanged before and after.
- A fact goes into a field. A comment stays only if it explains a value, states a rule or dates a future action, where the model, its tier or its generation is the odd one out. No history, no check dates, no restating the row.
- **One fact, one home.** Before writing a fact down, search for it. It belongs next to the code that uses it, else on the model's row, else in the blocks, else on the KB page the vendor already has. Create no files: a fact without a home goes in the report.
- Write a fact as wide as it was measured: which models, and whether a control was refused. Where two notes disagree, measure or drop both. When a comment goes, check that what it knew is still somewhere, or say that it is gone; the same for a filter that matches nothing today.
- Where a model has a pinned id (dated or versioned) and a bare one, the pinned id is the row users see and the one an Auto pick names. The bare id is a hidden `symLink` to it, as the vendor can repoint it. If the vendor documents only the bare id, say so in the report.
- `pubDate` is the first public availability, for hosts the creator's date (`kb/modules/LLM-editorial-pubdate.md`).
- Scores: LMArena text, style control on. A new model without a row gets the score of the model it succeeds plus a margin, written as `{ cbaElo: 1488 + 2 }`, so that it ranks above it and reads as a guess. The board refuses scripts: read it in a browser, or leave the scores and say so.

**Removing a row.** Resellers describe their models from the creator's rows: OpenRouter (`llmOrt*Lookup`), Bedrock (`llmBedrockFindAnthropicModel`), Azure (`llmsFallbackForOpenAIModel`). A row can be needed long after its vendor dropped the model, and without it the reseller's model loses its parameters. So a superseded model is hidden, unless its file says why it shows: then ask. Its row goes only when a 1-token call fails at the vendor and at every reseller, for the alias and for each dated id, and no Auto pick names it. A permission error means the model exists for others. If only a reseller serves it, the row stays, hidden, with the id on the vendor's deny list.

## 4. Follow through

Grep the id of the model it succeeds, and its family, across `src`, `tools` and `kb`: each hit is a place that may need the new one. These were forgotten before:

- resellers: the OpenRouter lookups and their allowlists, Bedrock (`KNOWN_MANTLE_ONLY` for GPT, the interface allowlist for Claude), Azure, and hosts that copy a row (`// = <file> '<id>'`)
- the name in chat: print the new ids through `prettyShortChatModelName`
- Auto picks (`model.domains.editorial.ts`): after a new model, a new price or new scores. A pick must answer on a free key where the vendor has one
- adapters that match ids, and the tokenizer table (`tokens.approximate.ts`)
- a new parameter or value: the registry, the server types, both editors (`/llms:align-params-uis`)
- Draw, Speak and transcription models; KB pages; `kb/schedule.md` where present

## 5. Check

`node tools/develop/gen-llms-defs/generate-llms-defs.mjs`, `tsc`, `eslint`. A commit that should only move comments leaves the generated versions unchanged. Then list the vendor through the app's own code, to see that our parsing holds: `npx tsx --test tools/jobs/llm-listing-checker/llm-listing.checker.ts`. Only this vendor's row counts, and it proves nothing about what is upstream.

## 6. Commit

On local `main`, never pushed, from a worktree when `main` is not checked out. One subject line of at most 72 characters, the headline only: `LLMs: <Vendor>: <what changed>`. The rest is for the report. Per vendor, in this order, each only when there is something for it:

1. **Cleanup**, on a vendor's first run: the new blocks, comments and presets, with every row evaluating as before. Comments leave the generated versions unchanged; a preset rolls them, and so does another layout of a literal.
2. **Models**, with what follows from them.
3. **Defaults**: what changes a choice users did not make, such as hiding a visible model, showing a hidden one, or moving an Auto pick. Last and alone, so that the owner can drop it, and first in the report.

List what exists only on `dev` for after the rebase.

## 7. New capabilities

Whatever steps 1 and 2 found that the app does not support, and anything else users would notice beyond the models themselves, such as another default model for a feature. Do not build it. For each: what it does for a user, the possible shapes, nothing included, what each changes on `main` and on `dev`, the cost, and your pick. Then ask which to build, in which shape.

## 8. Website

Only for a change visitors would notice, with its own commit in `../website` where it exists. A role that changed in `<lineup>` changes the same line in `llm.price-history.ts`; the vendor page and its `connect-*` doc name current models. Tone: short, plain, specific, as in `blog-ops/sanity-import/converted/big-agi-2-is-almost-ready.mdx`.

## 9. After the release

A day or two after the deploy, look for failed requests on the new ids in PostHog (`aix_chat_generate_completed`, and the vendor's 400s).

## Report

What changed, what was measured and what is only documented, what upstream has that we do not, what the vendor's pages get wrong or contradict, bugs met on the way, and what is left to the owner.
