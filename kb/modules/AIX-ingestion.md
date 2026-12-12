# AIX Ingestion

Rule: AIX translates vendor output into particles and then fragments without transforming it, with minimal loss, ideally none. One fragment per vendor unit (block, part, item), in wire order, the same in streaming and non-streaming: no merging, splitting, reordering, dropping, rewriting or synthesized bytes. Presentation transforms (joining text, grouping reasoning, spacing, hiding, citation lists) happen at render.

Why: signed and encrypted units (Anthropic thinking, Gemini thought signatures, OpenAI encrypted reasoning) are valid only as produced, and a transform at ingestion cannot be undone.

## Conflicts

Open on `main` as of 2026-12-10, verified by code reading; measured by two live probes through the AIX Protocol Lab (416 generation requests on 2026-10-15, 294 on 2026-12-09), by a replay of 554 recordings (2026-12-09), and by the before-and-after runs of the six fixes of 2026-12-10 (141 live requests, 477 recordings). Next full re-measure, from scratch: `/audit:aix-ingestion`, due 2027-03. Delete an item once fixed; new items take the next free number in their letter.

Priority is the damage, not the order of work: `urgent` measured user-visible damage or hard failure on a common path; `high` the same on a common feature, or a hard failure on an edge path; `medium` record loss with minor effect, or an edge path; `low` synthetic only, no effect, or dead code. `(client tools)`: reachable only where the app sends client tools (main's chat sends none, `dev`'s does; auto follow-ups, code fixup and the capability probes do). `→` marks an expected effect, not measured.

Paths: `P/` = `src/modules/aix/server/dispatch/chatGenerate/parsers/`, `TX` = `.../chatGenerate/ChatGenerateTransmitter.ts`, `CR` = `src/modules/aix/client/ContentReassembler.ts`. S/NS = streaming/non-streaming.

Tests: `.../chatGenerate/chatGenerate.replay.test.ts` holds the captures to the rule for text (delivered and stored as sent); `ContentReassembler.test.ts`, next to `CR`, holds fragment boundaries at redacted blocks and hosted operations.

### Order of work

Ranked on 2026-12-10 by return: reach, damage when hit, size of the fix, risk. Size: S one area, M several files and tests, L a design, a persisted shape or render work. Each row is placed once in this section; a landed fix is deleted here with its rows.

| # | Fix | Rows | Reach | When hit | Size | Risk |
|---|---|---|---|---|---|---|
| 1 | Per-block citations and text units | T1, R1, R8, R16, P3, Q2, P18, P25, P34, P29, P23, P41, R11, P49 | every cited search answer | quotes and repeat citations missing | L | high: persisted shape, render ([CHAT-render-tree.md](CHAT-render-tree.md) P3). After the hosted-tool design: alone, later thinking is still dropped (9/10) |
| 2 | Generated audio and files stored | R10, P26, R17 | speech models, Gemini code-execution files | gone after reload; the breadcrumb replays as model text | L | high: persisted shape |
| 3 | OpenRouter reasoning stored and replayed | P33 | OpenRouter reasoning models | none measured | M | medium: persisted field; moot if OpenRouter moves to the Responses dialect ([LLM-openrouter-responses.md](LLM-openrouter-responses.md)) |
| 4 | Small replay rows | Q11, Q9, Q10, Q12, P50 | niche or none | none measured | S each | low |

Not in the order:
- **Tool-call replay** (client tools; one design with the hosted-tool storage, since a stored call needs to say whether it was cut, answered or interrupted): Q19, Q16, Q17, Q18
- **Hosted-tool storage design** (they wait for the stored form, see IR gaps): P4, P16, P24, P31, P48, P65, P7, P8, P12, P55, P17, P5, P52, R9, R13, R6, R14, S1, Q3, Q5, Q6, Q7, Q8, Q14, Q15
- **Issue system** ([aix/AIX-TODO-errors.md](aix/AIX-TODO-errors.md) holds their decisions and open work): Q1, P9, P13, P21, P39, P53, P58, P59, P60, P62, P63, P66
- **No action planned** (no measured effect, synthetic, by design or opt-in, or the defect of one old model): P6, P10, P11, P14, P19, P20, P22, P27, P28, P30, P32, P35, P36, P40, P42, P54, P56, P64, P68, T2, T4, T5, R4, R5, R7, R12, R15, S3, S5, S6

### Parse: Anthropic (`P/anthropic.parser.ts`)

- [ ] **P4** (urgent) Server tool blocks become `vp` placeholders, inputs cut to 512 bytes, results URL-only - `_handleCBS_ServerToolUse`, `_handleCBS_*Result`. The next turn disowns its own tool use (8/8 chains), drops the thinking after the removed blocks (25/28) and re-runs the tools (3/8); sent back verbatim, none of the three (0/8, 0/28, 0/8)
- [ ] **P3** (high) Only `web_search_result_location` citations forwarded; `char_location` (fetched documents) dropped; `encrypted_index` and owning block lost; title falls back to the URL. Replay without citations drops later thinking when isolated from P4
- [ ] **P7** (high) Container files inlined as `\n\n` + fenced text, images swap `hres` for `ii`, discards become a notice; file ids lost; the CSV replays as model-authored text - `createAnthropicFileInlineCompanion`, `createClientAnthropicFileInlineTransform`
- [ ] **P5** (low, client tools) Client `tool_use.caller` dropped; replay accepted
- [ ] **P6** (low) Unknown block types skipped in production, fatal to the stream in development builds and strict mode; `mcp_tool_use`/`mcp_tool_result` throw (MCP is never sent)
- [ ] **P8** (low) `web_fetch_tool_result` synthesizes a citation, the only fetch source left in the record - `_handleCBS_WebFetchToolResult`. Not replayed
- [ ] **P9** (low) Message `id`, `stop_sequence` dropped; `stop_details` become the refusal's `model-filter` record (`causeCode` the category, `detail` the explanation), replayed as `[ERROR]` (Q1)
- [ ] **P68** (low) A paused turn (`pause_turn`) stores a synthesized notice fragment (`flow-cont`, text 'Anthropic `pause_turn`') at the pause point - `_createAnthropicPauseTurnContinuation`, `chatGenerate.continuation.ts`. Rendered as a divider; not replayed

### Parse: Responses (`P/openai.responses.parser.ts`: OpenAI, xAI, Meta AI, Sakana)

- [ ] **P16** (urgent) `web_search_call`, `custom_tool_call`, `image_generation_call` become `vp`/`ii` only; ids, status lost; custom tool input cut to 50 chars. The next turn denies its own searches on OpenAI (3/3; sent back verbatim, it lists the queries 3/3) and loses the image-generation turn (Q6). Not reproduced on Meta, xAI, Sakana (0/6); Sakana discards replayed search items itself (equal input tokens with and without)
- [ ] **P48** (high) xAI: hosted search results arrive as encrypted `tco_` reasoning items and are stored as reasoning; the thinking strip (S1) removes them. grok-4.6 then invents earlier results (12 of 15 named URLs not among them; 20/20 real without the strip) or denies searching; grok-4.7 invents none and recalls 2 of 10. Kept, they add 5K to 10K input tokens to each later turn (2 chains, 2026-12-09)
- [ ] **P50** (medium) Sakana: Gemini-backed turns end with an empty message holding the annotation; S drops it, NS stores an empty text fragment
- [ ] **P12** (medium) Code interpreter outputs regrouped (logs joined, images last); synthesized image text, failure text and container expiry replay as vendor logs - `_forwardDoneCodeInterpreterCallItem`
- [ ] **P18** (medium) Annotation offsets part-relative and unlinked from their fragment: wrong span wherever a message is stored as several text fragments (Meta 4/4; OpenAI 0/11, xAI 0/40); `file_citation`/`file_path` dropped; `container_file_citation` loses offsets - `_forwardTextAnnotation`
- [ ] **P58** (medium) `response.failed` drops the misalignment explanation; the record keeps the message, code, type and param only
- [ ] **P59** (medium) An `error` before any text ends the read, so the `response.failed` after it is dropped, and with it the tool counts (it carries no `usage`)
- [ ] **P60** (medium) `nWebSearch` is read only past the `usage` gate in `_fromResponseMetrics`: a failed response carries `tool_usage` and no `usage`, so its searches are not counted. Moving it out shows a search-only cost on token-less failures
- [ ] **P19** (medium) xAI: leaked citation directives stripped by a grammar that misses two live forms on grok-4.6 (`render_inline_citation visamp...`; `<render_inline_citation citation_id="2"></render_inline_citation>`, 1 of 8 search turns), stored and replayed verbatim; 0/4 on grok-4.7. S holds back tail text, lost without `.done`, which xAI omits on truncation. A grok-4.6 defect (4.5 and 4.7 are clean): the filter goes when that model does - `XAIDefectiveCitationsFilter`
- [ ] **P66** (low) S: an `error` event after text is dropped when `response.completed` or `response.incomplete` follows, and merged into the `response.failed` record otherwise - `_withPendingError` (#1288)
- [ ] **P17** (low) Message and `function_call` item `id`/`status` dropped; unknown `phase` values dropped. Replay accepted, no measured effect
- [ ] **P49** (low) xAI: a message item kept open across later search and reasoning items is stored as two text fragments and replayed as two assistant messages
- [ ] **P11** (low) Summary parts joined with `\n\n` in S, with nothing in NS; NS skips empty summaries - `summaryPartEnter`. Summaries are not replayed
- [ ] **P20** (low) Reasoning item: an empty `tr_` synthesized as attach target (one `ma` per item); handle kept only with both `id` and `encrypted_content`: Sakana `rsn_` items carry no `encrypted_content` (3/3 streamed), so their reasoning is stored unsigned and not replayed; OpenAI, xAI, Meta send both (99/99)
- [ ] **P10** (low) S: `\n\n` before `output_text` parts with `content_index > 0` - `OPENAI_RESPONSES_SAME_PART_SPACER`. Not reproduced live (0/97 multi-part messages)
- [ ] **P21** (low) A salvaged `failed` response drops its error text; NS `cancelled`/`in_progress`/`queued` end as `ok` (synthetic)
- [ ] **P13** (low) `refusal` parts dropped; a refusal-only message stores nothing (synthetic)
- [ ] **P14** (low) `reasoning_text` dropped; never emitted by GPT-6 (0/87 items)
- [ ] **P55** (low) A failed `image_generation_call` (moderation block) is a `service-tool` record (effect `lost`, the vendor code in `causeCode`, its message in `detail`), replayed as `[ERROR]` (Q1); its id and status are lost (P16) - `_forwardFailedImageGenerationCallItem`
- [ ] **P56** (low) S: event types not in the union are skipped in production, fatal to the stream in development builds and strict mode; seen: `response.metadata` (moderation flags) from ChatGPT-backed relays

### Parse: Gemini (`P/gemini.parser.ts`, `P/gemini.interactions.parser.ts`)

- [ ] **P24** (high) `toolCall`/`toolResponse` (hosted search, URL context) become `vp`, args cut to 512 chars, never stored; their signatures land on the operation placeholder and go with it (156/156, R6). The next turn re-fetches URL context (3/3; verbatim 0/3). On search it re-searches and denies its earlier search (10/10 each), and so does the verbatim control (9/10, 10/10; input tokens equal in 7/10 pairs)
- [ ] **P26** (medium) Non-media `inlineData` downloaded, bytes not stored; the breadcrumb replays as model text
- [ ] **P25** (medium) Grounding becomes message-wide citations; `groundingSupports`, `searchEntryPoint`, `citationMetadata`, `retrievalMetadata` dropped; a chunk without `web` is dropped
- [ ] **P31** (medium) Interactions: tool steps become `vp` cut to 80/240 chars in S, skipped in NS, never stored (8 on the wire, 0 stored); unknown steps, `user_input`, empty text skipped. The replayed turn is not read (Q14)
- [ ] **P52** (medium) Interactions: the NS (Recover) parser ignores `environment_id`, so the next turn gets a fresh sandbox
- [ ] **P22** (low) Empty text parts collapsed; their signature moves to the preceding text - `COLLAPSE_EMPTY_TEXT_PARTS`. Accepted on replay (21/21)
- [ ] **P30** (low) Interactions: thought summary items concatenated into one reasoning run - `_emitThoughtSummary`
- [ ] **P27** (low) A `functionCall` whose args are not an object is skipped with its signature in production, fatal in development builds and strict mode (synthetic); `OUTCOME_DEADLINE_EXCEEDED` output moved into error text
- [ ] **P28** (low) Interactions: synthetic markdown in text (`[Image: uri]`, `[Document: uri]`, `[Video: uri]`, the NS Recover diagnostics) (synthetic)
- [ ] **P29** (low) Interactions: citations disabled - `DISABLE_CITATIONS`
- [ ] **P23** (low) Consecutive text parts carry no boundary and merge (T1). Not reproduced (0/12 2.5 URL-context runs, 0/21 3.x NS)
- [ ] **P54** (low) A 0-byte code-execution file (`inlineData` without `data`) is skipped; Gemini fails its own continuation right after (in-band 400)

### Parse: DeepSeek Messages (`P/deepseek.messages.parser.ts`, over `P/anthropic.parser.ts`)

The Anthropic rows apply where DeepSeek sends the same blocks (P4, P8). Its own:

- [ ] **P65** (medium) The web tools' calls and results become `vp` placeholders, as P4. The `signature` of a link read is dropped with them: the next turn cannot quote a page read earlier (0/6 without, 6/6 with)
- [ ] **P64** (low) Thinking `signature` not stored, by choice: it is a UUID the vendor does not check, and stored it would replay to Anthropic as a signature. Reasoning is sent back as unsigned text, on tool turns only ([LLM-deepseek-messages.md](LLM-deepseek-messages.md))

### Parse: Chat Completions (`P/openai.parser.ts`)

- [ ] **P33** (medium) OpenRouter `reasoning_details` `signature`, `data`, `id`, `format`, `index` stripped by the schema; encrypted reasoning skipped (an encrypted-only turn stores no `ma`); none replayed (0/6 turns: Anthropic, Gemini, OpenAI). Turn-2 reasoning tokens exceed the verbatim send in 1 of 5 pairs
- [ ] **P32** (medium) NS keeps `<think>` tags in the text, by choice; S splits them into reasoning and drops the whitespace before the opening tag. A stream carrying both the tags and `delta.reasoning` stores both (synthetic: MiniMax-M4 sends `reasoning_content` only)
- [ ] **P34** (medium) `annotations`, Perplexity `search_results` become message-wide citations (`snippet`, `last_updated`, `source` dropped; S stores them before the text, NS after); an annotation that is not a `url_citation` is ignored, with a log
- [ ] **P62** (medium) OpenRouter: the read ends at the in-band `{error}` chunk; the `finish_reason` and billed-usage chunks after it are dropped
- [ ] **P35** (low) NS stores `content` before reasoning; S stores reasoning first
- [ ] **P36** (low) NS merges `reasoning_content` and `reasoning_details` into one `ma` (synthetic; no live provider sends both)
- [ ] **P39** (low) `refusal` never read (synthetic)
- [ ] **P40** (low) Audio `id` dropped, transcript kept only as the label; OpenRouter non-`data:` images dropped (synthetic)
- [ ] **P63** (low) Unknown `finish_reason` values are dropped: the message gets a `model-unfinished` notice, 'The response may be incomplete: the service gave no finish reason.'

### Parse: Bedrock (`P/bedrock-converse.parser.ts`, Anthropic-on-Bedrock)

- [ ] **P42** (low) Converse delta and block kinds that are not listed are skipped in production, fatal to the stream in development builds and strict mode; NS assistant images ignored
- [ ] **P41** (low) `contentBlockIndex` discarded: adjacent text blocks land in one stream (synthetic); → adjacent unsigned reasoning blocks (gpt-oss) join one `ma`
- [ ] **P53** (low) Anthropic-on-Bedrock: an exception frame crashes the Anthropic parser's error handler; the vendor text survives only in the `dispatch-parse` detail's input head (synthetic)

### Transmit

- [ ] **T1** (high) `endMessagePart()` emits nothing: unit boundaries never reach the client, so text split by citations merges. Messages wire: 300 of 537 text blocks stored joined to the block before (215 Anthropic and DeepSeek recordings, 2026-12-09); other wires: 0 (339 recordings) - `TX`
- [ ] **T2** (low) A missing function-call id is synthesized as `aix_*` - `serverSideId`: on Gemini in S and NS, on Chat Completions in S only (a missing NS id fails the schema). Not seen on Gemini (0/9 calls on 2.5 Flash, 3.8 Flash, 4 Carbon)
- [ ] **T4** (low) NS re-serializes tool-call args with `JSON.stringify` on Anthropic, Bedrock, Gemini; no replay effect. Chat Completions NS keeps vendor bytes
- [ ] **T5** (low) Argument chunks for an earlier call arriving after a later call opened throw `arguments id mismatch` and kill the stream (synthetic)

### Reassemble (`CR`)

- [ ] **R1** (high) The text cursor stays open across `urlc` and `svs`, and boundaries never arrive (T1): text split by citations becomes one fragment - `onAppendText`. A merge drops later Anthropic thinking when isolated from P4
- [ ] **R8** (high) `urlc` collected into one annotations fragment per message: on Anthropic (no offsets) a repeat URL is dropped whole; elsewhere ranges merge; first title wins - `onAddUrlCitation`
- [ ] **R16** (high) `createDVoidWebCitation` (`chat.fragments.ts`) drops `textSnippet` without offsets: every Anthropic `cited_text` is lost
- [ ] **R9** (medium) `vp` placeholders removed when text arrives and at stream end: the op log (queries, URLs, code, output) is lost
- [ ] **R10** (medium) Generated audio, video, inline downloads stored as text breadcrumbs, bytes not stored; the breadcrumb replays as model text
- [ ] **R13** (medium) A new operation reuses the last transient placeholder even when later fragments follow it, stored out of order on abort; on non-completed outcomes placeholders are rewritten into errors - `onSetOperationState`
- [ ] **R6** (medium) Fragment-scoped `svs` attaches to the last fragment of any kind and replaces its vendor namespace: Gemini hosted-tool signatures land on the operation placeholder (156/156), where a later one overwrites them (116) or they go with the placeholder (40); never on text or calls - `onSetVendorState`
- [ ] **R7** (low, client tools) `_fci` args append to the last fragment (no id): a particle between a call and its argument chunks fails the message with an `aix-unknown` record ('Part of the response could not be processed.') and cuts the arguments there. No parser sends one (synthetic); an issue stated between the chunks would ([aix/AIX-TODO-errors.md](aix/AIX-TODO-errors.md), no function-call guard) - `onAppendFunctionCallInvocationArgs`
- [ ] **R4** (low) `trs` overwrites the signature on the last `ma` with no closed check; creates an empty `ma` when none - `onSetReasoningSignature` (synthetic)
- [ ] **R5** (low) Unsigned reasoning merges into the last unclosed `ma`: Responses items without `encrypted_content`. Live only on Sakana (`rsn_` items, P20), where none merged (0/4) - `onAppendReasoningText`
- [ ] **R11** (low) Responses message items without a phase merge into one fragment; a pending phase can land on another item's text (synthetic; GPT-6 tags every item)
- [ ] **R12** (low) Generated PNGs re-encoded to WebP or JPEG at q0.98 unless Labs lossless images is on: hits code-execution charts (Gemini image models return JPEG) - `onAppendInlineImage`
- [ ] **R14** (low) One `upstreamContainer` per message, last write wins; handle dropped without `expiresAt` (synthetic)
- [ ] **R15** (low) Opt-in Vertex redirect resolution rewrites URLs in text and citations (citations keep the redirect in `vndGemVertexUrl`) - `vertexLinksResolveFragments`
- [ ] **R17** (low) A generated-media breadcrumb inherits the media part's Gemini signature, replayed on synthesized text

### Store

- [ ] **S1** (low) `historyStripThinking` deletes `ma` fragments from older assistant messages, after each turn and on Beam accept, when the user sets the reasoning policy to `last-only` or `discard-all`. The default is `all` since 2026-12 (`chatReasoningPolicy`). `last-only` deletes xAI search results (P48), and on OpenAI GPT-6.2 and later makes the API remove the reasoning that is left ([LLM-openai-responses.md](LLM-openai-responses.md), "Reasoning continuity"); elsewhere no 400 and minor token changes
- [ ] **S6** (medium) Reasoning "inline" converts `ma` to text with a new `fId`, dropping signature, redacted data and `vendorState`; replayed as assistant text
- [ ] **S3** (low) An edited error part loses its `hint` (data at rest: AIX writes no error parts)
- [ ] **S5** (low) Duplication rebuilds parts from named fields; no field lost today, a new optional part field would be (the exhaustive check covers `pt` only) - `duplicateDMessageFragments`

### Replay (`aix.client.chatGenerateRequest.ts`, adapters)

- [ ] **Q1** (high) Assistant issues with effect `failed` or `lost` replay as `[ERROR] ...` model text when the turn has other content (`aixIssueReplayText`: the sentence, plus the vendor's detail for `service-*` and `model-*`); error parts stored before the records replay their text, parse issues with up to 2,048 chars of raw response JSON. The model reads them as its own output. A turn of errors alone is not sent
- [ ] **Q2** (high) Void fragments other than reasoning are skipped, so citations are not replayed (R8); replay without citations drops later Anthropic thinking when isolated from P4
- [ ] **Q5** (high) Anthropic: model image parts sent as user content at their position (`hotFixMapModelImagesToUser`, 3/3): a leading image joins the user's prompt, any other splits the assistant turn. The model attributes the chart to the user ('The chart image came with your first message; I didn't create it'); → later thinking in that turn is dropped
- [ ] **Q6** (high) OpenAI: assistant images sent as a user `input_image`: an image-generation turn dissolves into the user message, a code chart splits the assistant turn
- [ ] **Q19** (high, client tools) A call cut mid-arguments (a cut stream, the output limit) is stored and sent back with half its JSON: 400 on Fireworks on every later turn ('tool_calls[].function.arguments ... must be a JSON object string', 2/2), accepted by Alibaba and Baseten. Every wire stores the cut call, with no mark that it was cut. Adapters disagree on what such arguments become: `{}` on Anthropic and Bedrock, `{ output: <text> }` on Gemini, the text as stored on Chat Completions and Responses
- [ ] **Q16** (high, client tools) Bedrock Converse has no pairing pass: a call stored with no result (an interrupted turn) is sent unanswered → a 400 on every later turn. The other four adapters answer it with `[result omitted]`. Adapter output, not sent
- [ ] **Q7** (medium) Gemini: a hosted `codeExecutionResult` replayed under role `user`, splitting the model turn (accepted)
- [ ] **Q9** (medium, client tools) DeepSeek on Chat Completions (custom hosts): every `ma` concatenated onto the last tool-call message, `''` sent on earlier ones; accepted, prefix-cache hits lost each iteration. The Messages wire sends each step's reasoning on its own tool turn
- [ ] **Q14** (medium) Gemini Interactions: a model turn is replayed as a text-only `model_output`: reasoning and its signatures are not sent, tool steps have no stored form (P31) - `gemini.interactionsCreate.ts`. Antigravity does not read it: 'there is no previous turn' 2/2, turn-2 input at 5,527 tokens whatever the replayed text; it reads its own steps sent back verbatim (28,580 tokens)
- [ ] **Q11** (medium) Anthropic: with thinking off on Haiku 5.x and Sonnet 5.x, earlier turns' thinking is not replayed (it cannot be bound there, and a prefix change would 400 on newer accounts); an only-thinking reply is sent as an empty assistant turn - `_stripThinkingBeforeCurrentTurn`
- [ ] **Q17** (medium, client tools) A tool result whose call was never stored is sent with no call on Anthropic, Gemini and Bedrock → a 400; Responses and Chat Completions drop it. Adapter output, not sent
- [ ] **Q3** (low) Anthropic: a `\n` text block inserted between contiguous thinking blocks - `hotFixAntSeparateContiguousThinkingBlocks`. Binding-neutral; 5.x models accept contiguous thinking; most insertions sit where P4 removed hosted blocks
- [ ] **Q8** (low) OpenAI: `attachCodeInterpreterCallOutputs` overwrites `outputs` per stored tool result, only the last replays (synthetic)
- [ ] **Q12** (low) Chat Completions: each stored text fragment of a turn is sent as its own assistant message, or squashed with `\n\n\n---\n\n\n` on DeepSeek and Perplexity (`hotFixSquashTextSeparator`). Accepted by Mistral small and Moonshot kimi-k2.6, and by OpenAI gpt-4.1-mini and gpt-5.2 with 9 in a row (2026-12-09)
- [ ] **Q15** (low) OpenAI: a code cell whose only output is an image, replayed once its container handle has expired, is sent as a `function_call` `execute_code` with a synthesized `[result omitted]` output (`_pairInteriorFunctionCalls`), the image as a user message (Q6). Accepted
- [ ] **Q10** (low) Gemini: an assistant turn holding only `ma` fragments emits no model content, leaving two user contents adjacent (synthetic)
- [ ] **Q18** (low) A stored empty text is sent as an empty text on Gemini, Responses and Bedrock (adapter output): chats stored on Chat Completions vendors before 2026-12-10 hold one after their tool calls, and Bedrock gpt-oss stores one at the start of a reply, which it accepts back (1/1). Not sent elsewhere

## IR gaps

- Text part has no unit identity (R1, R11)
- `ma` holds one signature (R4)
- Citations have no owning unit and no vendor object (P3, R8, R16)
- Hosted tool blocks, items and steps have no stored form (P4, P16, P24, P31); xAI search results survive only as reasoning (P48)
- `hosted_resource` has no inlined-content form (P7)
- `tool_invocation` has no vendor fields (P5)
