# Meta AI (`metaai`) over the Responses dialect

Vendor `metaai` ("Meta AI"; the product is the Meta Model API at dev.meta.ai) serves the Muse models at `https://api.meta.ai/v1` behind a bearer key. big-AGI drives its Meta chat picker over the OpenAI Responses dialect (`chatGenerate.dispatch.ts`, `RESPONSES_ONLY_DIALECTS`), reusing `aixToOpenAIResponses` (Meta row in `_RSP_DIALECT_QUIRKS`) and `createOpenAIResponsesEventParser('metaai')`; `metaai` is one of the `AixWire_Vendors.RSP_VENDORS` (`aix.wiretypes.ts`), the Responses vendors that share the wire format but keep a private `_vnd` namespace for continuity state. The initial wire checks ran on 2026-09-02; docs are `https://dev.meta.ai/docs/<page>.md` (index `docs/llms.txt`) and disagree with the wire where marked.

## Catalog

- On 2026-12-17, `GET /v1/models` listed 12 ids across [Meta's model families](https://dev.meta.ai/docs/models). Seven belong in the Responses picker. Six generate text (`muse-wonder-1.0`, `muse-ember-1.1|1.0`, `muse-spark-1.3|1.2|1.1`) and `muse-image-1.0` generates images. The Contributor twins are gone.
- The mapper filters speech transcription (`muse-voice-transcribe-1.0`), segmentation (`sam-3.1`), [live voice](https://dev.meta.ai/docs/muse-realtime-voice) (`muse-realtime-voice-1.0`) and [video](https://dev.meta.ai/docs/muse-video) (`muse-video-2.0`). Images need explicit curation. [Muse Image 2](https://dev.meta.ai/docs/muse-image) uses `/v1/images/generations` and `/v1/images/edits`. On `POST /v1/responses`, Image 2 with the image tool returned 400, Video 2 returned 400 and Realtime Voice returned 404 (2026-12-17).
- After filtering, uncurated ids are guessed by line (`muse-<line>-<version>[-contributor]`): a new version inherits context, interfaces and params from its newest curated sibling of the same tier, never the price; Contributor ids stay hidden. An unknown line gets a null context window, which keeps it off the llm-registry-sync push.
- Wonder (preview): 1,048,576 context, same inputs and request surface as Spark; $4 in / $20 out / $0.20 cached per 1M, Standard only (no Contributor tier on the API). Muse Wonder Full is Muse Code only; `max` effort does not select it.
- Ember: 1,048,576 context, 524,288 documented output, same request surface, Standard only. 1.1: $0.07 in / $0.35 out / $0.002 cached per 1M at any length. 1.0: $0.10 / $0.50 / $0.004 up to 200K input tokens, $0.30 / $1.50 / $0.012 for the whole request above it.
- Spark: 1,048,576 context, text/image/video/PDF/audio in (1.3 audio degraded), text out. Standard $1.25 in / $4.25 out / $0.15 cached per 1M. Web search +$2.50 per 1K queries. Muse Image 1 and 2 cost $0.01 per generated image.
- Release dates are editorial (Spark 1.1 2026-07-09, Muse Image 2026-07-07, 1.2 2026-08-05, 1.3 2026-09-02, Wonder 1.0 2026-10-12, Ember 1.0 2026-11-09, Ember 1.1 2026-12-08); `/llms:update-models metaai` holds the source list.
- Open weights, not on the API: Muse Spark Open (816B-A42B, 2026-10-15, 1M context, text/image/audio/video in; effort `low|medium|high|xhigh`, default `xhigh`, reasoning always on; temperature 1.0 recommended) and Muse Glimmer (30B dense, distilled from Spark, 2026-08-10, text/image in, 128K default context; effort `low|medium|high|xhigh`, `reasoning_strength` in its docs, default `high`, reasoning always on; temperature 1.0 on the model card). OpenRouter's `meta/muse-spark-open` and `meta/muse-glimmer-30b` take pubDate, interfaces and effort from `llmOrtMetaLookup` (`_ortOpenWeightMetaModels`); its unversioned `meta/muse-wonder` and `meta/muse-ember` resolve to the line's oldest curated version, their launch listing.

## Request contract

- Unknown top-level parameters 400 (`unknown parameter X`); unknown nested keys are ignored. `seed`, `stop`, `n`, `logit_bias`, `response_format`, top-level `verbosity`, `conversation` all 400. The adapter's zod strip keeps the body clean.
- `tool_choice`: only `auto` (`none`, `required`, named 400). Tools policy `any` degrades to `auto` for this dialect, with a steering hint appended to `instructions`.
- Under `auto`, every Muse model writes one commentary line before a function call; `reasoning.summary` moves it into a reasoning item on Wonder 1.0, Spark 1.2 and 1.1, not on Spark 1.3. Callers that expect a single call skip leading text.
- Spark 1.1 can leak its call markup as text instead of a `function_call` item.
- Through OpenRouter, the Meta-served ids reject `tool_choice: 'required'` as well; the Chat Completions adapter sends `auto` for every OpenRouter model.
- `truncation`: only `disabled` (`auto` 400, schema notwithstanding).
- `reasoning.effort`: `minimal|low|medium|high|xhigh`, plus `max` on `muse-wonder-1.0`, `muse-ember-1.1|1.0` and `muse-spark-1.3`. Spark 1.1 and 1.2 400 on it. `none` parses but 400s on every Spark, Wonder and Ember. Omitted = `max` on Wonder and Ember, `high` on Spark - expensive on trivial prompts (95-250 reasoning tokens for "pong"). `reasoning.summary` `auto|concise|detailed` accepted; summaries are often `[]`. No raw reasoning text ever.
- `max_output_tokens` >= 16 (the adapter floors it); reasoning shares the budget - a tight cap returns `status: incomplete` with an EMPTY `output[]`. No enforced ceiling below 1M.
- `store` defaults to TRUE upstream. The adapter sends `store: false` + `include: ['reasoning.encrypted_content']`, the documented stateless path. `include` + `previous_response_id` is a 400 - never combine.
- Accepted: `instructions`, `temperature` 0..2 (2.0 is degenerate: rambling `incomplete` replies and an occasional 500 `internal server error`; the sweep records 0..1.5 as reliable), `top_p` (0,1], `metadata` (<= 16 pairs), `user`, `prompt_cache_key`, `safety_identifier`, `parallel_tool_calls`, `max_tool_calls`, `text.verbosity`, `service_tier` (normalized to `auto`). Spark is tuned for temperature 1.0, which the API applies when a request names none (the response echoes `temperature: 1`).
- Function tools: flat `{type: 'function', name, parameters}`, `strict` defaults to false (the schema page says true - wrong), names take at most one dot. `web_search` takes `search_context_size` and `user_location`; the adapter's `external_web_access` is tolerated, `filters.allowed_domains` 400s. `include: ['web_search_call.action.sources']` populates `action.sources` (URLs only), which the parser reads. The documented `include: ['web_search_call.results']` instead adds an item-level `results[]` of `{type: 'text_result', title, url, snippet}` (titled, snippets empty; 2026-10-21) - not requested. `code_interpreter` and `image_generation` on Spark 400; `custom` 400s on every model ("not supported on this endpoint"), although tool-calling.md documents it.
- Structured output: `text.format` json_schema / json_object, Responses-only.
- Tool pairing is enforced both ways: an unmatched `function_call_output` and a dangling `function_call` both 400 (`_pairInteriorFunctionCalls` covers the latter).

## Stream and items

- OpenAI-shaped SSE (`event:` + `data:` lines) terminated by a bare `data: [DONE]`, which OpenAI's Responses does not send - the executor ignores it after the terminal event. Terminals: `response.completed` | `response.incomplete` | `response.failed`; a top-level `error` event can arrive mid-stream.
- `response.output_text.done` is not reliably emitted; `content_part.done` / `output_item.done` close text. `response.in_progress` repeats once per model iteration in tool loops (DEV diff warning only).
- Parallel function calls and web searches stream interleaved (item N+1 opens before item N closes). The parser's item-visit state machine logs DEV mismatches but decodes every call and search.
- Reasoning items are `{type, id, encrypted_content, summary, status}` - no `content`. The streamed id is composite `rs_<response>:rs_<inner>`; `response.completed.output[].id` repeats it verbatim on single-iteration responses and drops to the bare `rs_<inner>` in multi-iteration tool loops - treat ids as opaque. Either form replays (id is optional when `encrypted_content` is present). Blobs are Meta-private: they live in the `metaai` `_vnd` namespace (`aix.wiretypes.ts`, `chat.fragments.ts`) and never cross vendors - Meta 400s on a foreign or expired item.
- Assistant preamble before tool calls carries `phase: 'commentary'`; captured and resent.
- `web_search_call.action.open_page` may lack `url` on failed opens (schema made nullish); web search items can carry `status: 'failed'`.
- `muse-image-1.0` streams no item events (`response.created` -> `response.completed` only): curated `LLM_IF_HOTFIX_NoStream`, the NS parser reads `image_generation_call.result` (base64 WebP, no `output_format` echo - mime sniffed from the base64 magic). It accepts only the `image_generation` tool.

## Errors, headers, CORS

- Envelope `{error: {code, message, param, type}}`; `code` is null on validation errors - branch on `type` + HTTP status. 401 `invalid_api_key` for both a wrong and a missing key; unknown model is 404 `model_not_found`; 429 carries `Retry-After`; 504 affects non-streaming only.
- `x-ratelimit-{limit,remaining}-{requests,tokens}` on Spark generations only; limits are per team and per tier. `x-request-id` on most responses.
- CORS: `access-control-allow-origin: *`, `allow-headers: *`, methods `GET,POST,DELETE,OPTIONS`, on preflights and on error responses - browser-direct (CSF) works. No `expose-headers`, so rate-limit headers are invisible client-side.

## Deliberately not wired

- Resume / delete (`GET`/`DELETE /v1/responses/{id}`): served OpenAI-identically, but the client lever is globally off and the adapter's `include` gate is coupled to `store: false`.
- The `computer` tool (`{type: 'computer'}` -> `computer_call` items with batched actions; Responses only, accepted by Wonder and every Spark) and the Anthropic-shaped `POST /v1/messages` (a stateless adapter over the Responses pipeline).
- `tool_search` + `namespace` tools, `context_management` / compaction items, `frequency_penalty` / `presence_penalty`, `prompt_cache_retention`, `background`, `POST /v1/responses/input_tokens` (its count includes ~157 injected scaffolding tokens and is not comparable to `usage.input_tokens`).
- Meta's `input_video`, `input_file` (PDF) and `input_audio` are unwired. The Responses adapter renders a user video URL as text. AIX's `inline_audio` is only enabled on the model side.

Maintenance: `/llms:update-models metaai` (catalog, prices), `tools/develop/aix-protocol-lab` flavor `metaai-responses` (protocol), `tools/develop/llm-parameter-sweep` dialect `metaai` + `/llms:verify-parameters metaai` (parameter acceptance).
