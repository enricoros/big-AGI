# OpenAI (`openai`) over the Responses dialect

Native OpenAI models carry `LLM_IF_OAI_Responses` and go to `/v1/responses` (`openai.responsesCreate.ts`, `openai.responses.parser.ts`); Chat Completions serves only OpenAI-compatible hosts. Definitions live in `openai.models.ts`, API-validated values in `tools/develop/llm-parameter-sweep/llm-openai-parameters-sweep.json`. Facts below were measured on the live API unless marked as docs.

## Catalog

- GPT-6: Astra (2026-09-03) > Sol > Luna (2026-09-22), plus GPT-6.1 Sol (2026-09-29) between Astra and 6 Sol, and GPT-6.1 Terra (2026-10-26) below 6.1 Sol. GPT-6.2: Astra > Sol (2026-11-17). GPT-6.1 Astra was pulled before release and has no id; `gpt-6`, `gpt-6-terra` and `gpt-6.2` 404. GPT-5.6: Sol > Terra > Luna. Tier names carry no rank across generations: Sol was the 5.6 flagship and is the GPT-6 middle tier.
- GPT-6.3: Astra only (2026-12-11): 6.2 Astra's sizes, prices and contract, cutoff May 18, 2026, except `reasoning.mode` and Ultrafast 400. Audio input, the `video_read` tool and persistent reasoning work on 6.3 Astra and its Healthcare configuration only (below); of the three, persistent reasoning is supported. AWS hosts it as `openai.gpt-6.3-astra` (card: 130,000 max output, no audio input).
- Healthcare configurations (`<base>-healthcare`, eligible customers, defined hidden): 6.3 Astra, 6.2 Astra and Sol, 6 Astra, 6.1 Sol, 6.1 Terra, 6 Luna. Base rates and contract except service tiers, detailed in the definitions' comment.
- Unlisted tier ids: `gpt-6.3-sol`, `-terra` and `-luna` are not published, and a generation ships tier by tier. `_inferOpenAITieredModel` in `openai.models.ts` covers any `gpt-<generation>-<astra|sol|terra|luna>` id the table lacks, on native OpenAI, Azure, compatible hosts and the OpenRouter lookup.
  - Donors: the curated tiers of the same generation (GPT-6 for 6.x), else of the newest generation before it (GPT-6 for a GPT-7 id).
  - Inherited: the narrowest contract, meaning the interfaces and parameters every donor has, the enum values every donor accepts, and the smallest sizes. For GPT-6 today: effort low..max, Fast only, no Pro mode, 1,050,000 context. A missing option is recoverable, an unsupported one is a 400, and releases have removed options (6.2: Flex; 6.3 Astra: Pro mode, Ultrafast).
  - Not inherited: the price (within GPT-6, 2 of 4 successions of a tier changed it: Astra 6 to 6.2, Sol 6 to 6.1), rate overlays, `pubDate` (the API's `created` fills it), benchmarks.
  - Shown as `[?] GPT-6.3 Sol`, listed above the curated generations when its generation is new. It is outside `LlmsOpenAIModelId`, so no editorial pick can name it, and the DEV check reports it as unknown: verify and add the definition.
  - A suffixed id of an uncurated tier (`gpt-6.4-astra-healthcare`) takes that tier's inferred contract, shown as `[?] GPT-6.4 Astra [healthcare]`, as the prefix match gives a suffixed id of a curated tier its base's. New tier names are not inferred: bare `[?]` fallback, no context window.
- Ids are stable tier pointers, no dated snapshots. All GPT-6.x ids: 1,050,000 context (922,000 max input where the model page states one), 128,000 output, text and image in (6.3 Astra: audio too). Terra's limits and pricing follow its [model card](https://developers.openai.com/api/docs/models/gpt-6.1-terra).
- Knowledge cutoffs (model pages): 5.6 Feb 16, 2026; 6 Sol Apr 20; 6 Astra and 6.1 Sol Apr 30; 6 Luna and 6.2 Astra May 18; 6.2 Sol Jun 1.
- Prices: 272K tier on total input (2x input and cache, 1.5x output above it), cache writes 1.25x input, cache reads 10% of input (5% on 6.1 Sol, 6.1 Terra and 6.2), web search $10/1K calls. See `LLM-pricing-pipeline.md`.

## Request contract

- `reasoning.effort`: Astra, 6.1 Sol and 6.2 low..max; the other Sol, Terra and Luna tiers none..max. `minimal` 400s on GPT-5.6 and GPT-6.
- `temperature`, `top_p`, logprobs: only at effort `none`, so never on Astra, 6.1 Sol or 6.2. The client lifts `LLM_IF_NoTemperature` there (`aix.client.ts`).
- `reasoning.mode: 'pro'`: every GPT-5.6 to 6.2 tier, every effort, every service tier; not on GPT-6.3 Astra (400: the API names `reasoning.mode` as not supported), whose definition omits the parameter. The answer arrives as one delta; each request adds input tokens of scaffold, by model: 1.4K on 6 Sol and 6 Luna, 1.5K on 5.6, 1.7K on 6.1, 1.8K on 6 Astra, 1.9K to 2.0K on 6.2, and 8.9K to 9.5K on the Healthcare configurations (2026-12-21); ~35K with web search.
- `service_tier`: `flex` echoes as served, and so does `fast` on GPT-6, where `priority` is served as `fast`; on GPT-5.6 both `fast` and `priority` echo `priority` (2026-12-14). `auto` serves `default`. The parser prices the two names alike. Fast is 2x on every model we expose it for except GPT-5.5 (2.5x); the parser applies that per served model, the parameter's price preview stays at 2x. Below 5.6 (2026-12-21): 5.5, 5.4, 5.4 mini, 5.2 and 5.1 serve Flex and Fast, 5.4 nano Flex only, 5.3 Codex Fast only; the Pro models and `chat-latest` accept `fast` and serve `default`, and 400 on `flex`, though the pricing page lists Flex rates for 5.5 Pro and 5.4 Pro.
- GPT-6.1 Terra exposes Flex/Fast. Ultrafast is rejected, including through a streamed `response.failed` after HTTP 200.
- `service_tier: 'ultrafast'` (2026-09-29): GPT-6 Astra, GPT-6.1 Sol (2026-10-08) and GPT-6.2 Astra and Sol on Responses only, 6x on every token class (6.2: 3x through 2027-02-28) in both context tiers, echoed as `ultrafast` from `response.created`, usage shape unchanged. Every other model, GPT-6 Sol down to GPT-5.5, and Chat Completions 400 `Invalid service_tier argument`, but GPT-5.6 Sol (preview access per docs), which accepts it and serves `priority` (2026-12-14). Streaming and non-streaming both serve it (6 of 6 calls, 2026-10-05). Since 2026-10-21 the same 400 also signals a project or organization tier restriction (docs: suffix "The requested service tier is not allowed for this project."; covers default, flex and priority, with `fast` evaluated as `priority`). Models opt in through `enumValues` on `llmVndOaiServiceTier` (`gpt-6-astra` and its `::pro` variant, `gpt-6.1-sol`); the Chat Completions adapter throws on it for native OpenAI (OpenRouter serves it, see below); the parser prices 6x only on an `ultrafast` echo.
- Caching is implicit with 24h retention forced: `prompt_cache_retention: 'in_memory'` 400s (AIX never sends it). Cold prompts report `input_tokens_details.cache_write_tokens`, warm ones `cached_tokens`.
- Tools: `web_search`, `code_interpreter`, `image_generation`, functions (auto, required, round trip). Hosted loops stream strictly serial; output items are `reasoning`, `web_search_call`, `code_interpreter_call`, `function_call`, `message` (with `phase`). Image generation tokens come in `tool_usage.image_gen`, outside `usage.output_tokens`: the parser does not price them.
- `image_generation`: when the tool sets no `complexity`, the server passes an explicit `reasoning.effort` to the image model as its complexity. gpt-image-2 and 2.5 reject every value, 2.6 anything outside low, medium, high. AIX sends gpt-image-2.6-flare with the effort clamped into that range, and no complexity when the effort is unset. A blocked image is a `failed` item with `error { code: 'moderation_blocked', message }` and no result; the response still completes.
- `web_search`: an omitted or null `user_location` is served as the United States. A type-only `approximate` location removes that default but leaves the model without one (gpt-6-luna then reports a made-up place), so AIX sends none; OpenAI models expose no geolocation parameter.
- Function tools: an omitted `strict` is normalized into strict mode, where every property becomes required. AIX sends `strict` explicitly, false unless strict tool invocations are requested.

## Reasoning continuity

- Capture: the parser stores `{ id, encryptedContent }` as `_vnd.openai.reasoningItem` on the `ma` fragment, only when both are present; `phase` rides on text fragments.
- Replay: the adapter sends reasoning items as `{ id, summary: [], encrypted_content }`, assistant messages with `phase`, function calls and outputs (call ids over 64 chars shortened), and code interpreter calls (OpenAI item id and a live container, else an `execute_code` function call). `web_search_call` items are not replayed; GPT-5.6 and GPT-6 accept reasoning items without their following search item and answer coherently. The GPT-6.2+ prefix check ignores them: on 6.3 Astra, dropping the search items before a reasoning item removes nothing (`input_transformations: []`).
- `reasoning.context`: `auto` | `current_turn` | `all_turns`. The default is `current_turn` up to 5.5 and `all_turns` on 5.6 and GPT-6. The adapter sends `all_turns` on gpt-5.4+, except at effort `none` and on Azure.
- Family rule (docs: guides/reasoning, "Preserve reasoning across calls"): items render only in the same model or a higher tier of the same generation (Luna to Sol to Astra, 6.1 Terra to 6.1 Sol, 6.2 Sol to 6.2 Astra). A downgrade (Astra to Sol) and a generation switch (6.1 Sol to 6 Astra or 6 Sol, 5.6 to 6, 6 to 5.5) drop them. No parameter overrides it.
- The omission raises no error or warning, and the echoed `reasoning.context` still says `all_turns`. Omitted items are not billed, so `usage.input_tokens` equals the reasoning-stripped history; that trace holds through OpenRouter's Responses endpoint.
- `input_transformations` (on every response since 2026-12, no opt-in; `[]` when nothing was removed, and filled only on the terminal event of a stream) lists each removed item as `{ type: 'reasoning', id, action: 'removed', reason }`. Reasons (docs): `prefix_mismatch`, `end_user_mismatch`, `model_mismatch`, `organization_mismatch`, `turn_boundary`. Measured: `model_mismatch` for 6.3 Astra items sent to 6.2 Astra or 6 Luna and for 6 Luna items sent to 6.2 Sol; `prefix_mismatch` after rewording the first user message, and when a chat leaves persistent reasoning; nothing removed from 6.3 Astra to its Healthcare configuration, nor when turn 2 adds instructions (they are outside the prefix). On GPT-6.2 and later a message edit or deletion mid-chat drops the reasoning after it, and so does a different `safety_identifier` (docs).
- Removing an older reasoning item removes the newer ones too, on GPT-6.2 and later: each was made with the older ones before it. Measured with the reasoning of the last reply alone sent back, which was the app's default (`last-only`): `prefix_mismatch` for all of it on 6.2 Sol at high effort and on 6.3 Astra in persistent mode, nothing removed on 6 Luna. So reasoning is kept and sent whole by default (AI content policies, the Reasoning row). What `all` costs, at turn 4 of a planning chat: 6.2 Sol 1,379 input tokens against 601, 17 KB of stored reasoning; 6 Luna 2,337 against 1,035, 34 KB; 6.3 Astra persistent (13 or 14 reasoning items per turn) 18,220 against 351, 345 KB. The resent reasoning is a stable prefix, so cache reads apply to it; the context it fills is the limit to watch in a long persistent chat.
- The parser sends each reason as an `input-transform` notice at the end of the reply, the notice Anthropic's dropped thinking blocks use, with the item ids: for every model, since it is also how a history rebuilt wrong shows. Two captures back it in the replay test; the protocol lab prints the vendor's list and the notice for a live turn 2 (`chain ... --live`).
- Consequence: after a family switch the model sees only the visible transcript. Facts that lived only in reasoning are gone, and the model may invent them (5.6 Sol produced a made-up code instead of saying it had none). This applies to model switches mid-chat and to mixed-family Beam rays. AIX has no family gate; the send-side lever is the Reasoning row of the AI content policies.
- Behavioral check (a code planted only in reasoning, then asked for): it worked on GPT-5.6; on GPT-6.x it is inconclusive, since same-model controls also answer NONE. Usage is no check on gpt-5.2: replayed items add no measurable input tokens there.
- Every OpenAI-compatible Responses service (native, Azure, Bedrock Mantle) shares the `openai` namespace, so a handle from one is replayed to another. Grok on Mantle breaks on it: its reasoning items 400 at OpenAI (`invalid_encrypted_content`), and OpenAI's 400 on Grok 4.6 (`invalid encrypted reasoning`), while Grok 4.3 and Gemma 4 accept them. Cross-organization replay, Azure, and GPT on Mantle are untested.

## Chat Completions

The native definitions route GPT-5.x, GPT-6 and 6.1 over Responses. On Chat Completions (compatible hosts): effort up to xhigh (`max` 400s), from `low` on Astra, 6.1 Sol and 6.2 Sol and from `none` elsewhere; function tools 400 unless effort is `none` on 6 Sol and Luna, and at every effort on Astra, 6.1 Sol and 6.2 Sol ("Function tools with reasoning_effort are not supported ... use /v1/responses"). Docs also require Responses for Terra's tool calls. On the native and Azure dialects the adapter strips `temperature`/`top_p` from gpt-5/6 and o-family ids.

## OpenRouter

- Every tier from GPT-5.6 to 6.2 is listed with a `-pro` id, and each id with a `:batch`; `openai/gpt-6.3-astra` has no `-pro`. A `-pro` id is the base model in pro mode; `llmOrtOaiLookup` maps it to the base definition with the mode pinned.
- Shut down at OpenAI and served through Azure: GPT-5, 5 mini, 5 nano, the 5.1 Codex family, 5.2 Codex, 4.1 nano, 4o 2024-05-13. GPT-5 Pro, o3, o3 Pro, GPT-4 and 3.5 Turbo 404 (2026-12-21).
- Chat Completions on OpenRouter accepts every effort (including `minimal`) and `temperature` at any effort, normalizing upstream. Effort is honored (`max` spent 8x the reasoning tokens of `low` on Sol), `reasoning.mode: 'pro'` reroutes to the `-pro` id, and function tools work together with reasoning.
- `service_tier` routes to the `openai/flex` and `openai/fast` endpoints on every model that exposes `llmVndOaiServiceTier` natively, with the native values (GPT-5.1 through GPT-6.3): `flex` bills 0.5x, `fast` and `priority` 2x (2.5x on GPT-5.5), echoed as `priority`. A tier the model lacks is served as `default`, by another provider at times (Flex on 6.2 by Amazon Bedrock, on 5.3 Codex by Azure). `ultrafast` routes to `openai/ultrafast` on Astra and Astra Pro, both dialects, echoed as `ultrafast` at 6x (2026-10-06); 6.1 Sol and its Pro id list it too (6.1 Sol: echoed `ultrafast` at 6x), and 6.2 Astra, Sol and Astra Pro serve it at 3x (2026-12-21). Wired through `_ORT_OAI_PARAM_ALLOWLIST`; the reported `cost` carries the tier.
- Auto picks match the exact `llmRef` first: OpenRouter lists `-pro` ids before the base on same-day releases.
- Responses-only features are not threaded through OpenRouter's Chat Completions: it never round-trips reasoning items.
- Cache-write pricing on `openai/gpt-5.6-*` keeps the both-prices heuristic (Anthropic-style breakpoints) until explicit cache controls land.

## Bedrock

- Mantle lists GPT-5.4 through GPT-6.3 Astra in us-east-1, GPT-5.4 and GPT-5.5 also under dated ids. AWS also lists GPT-5.4 and later as bedrock-runtime foundation models with `us.`/`global.` profiles.
- `KNOWN_MANTLE_ONLY` gives each curated id its label, sizes, price and reasoning, for the bare id (Mantle Responses route) and for its `us.`/`global.` profiles, which go through Converse: Mantle serves no geo or global ids, and bedrock-runtime `/openai/v1` (Responses on profile ids, per the cards) is not wired. A dated id is hidden behind its alias, which carries the profiles.
- Our API key and IAM keys get 401 `access_denied` (Mantle) and 403 (Converse) on every GPT-5.4+ id, so these routes are not live-verified here.

## Shipped, not adopted

Async tool calling (`async: true` on tools; the model answers before the result and may emit two message items), `configuration_update` input items (change effort mid-conversation, cache prefix intact), `prompt_cache_options.ttl` (next paragraph), the `{ type: 'computer' }` tool (no display parameters, `computer_use_preview` 400s; one `computer_call` carries an `actions[]` batch, the screenshot returns as `computer_call_output.output`, no `current_url`), `shell` and `apply_patch`, programmatic tool calling, image detail `original`, WebSocket mode (docs recommend it for Ultrafast in tool-heavy loops; AIX streams over HTTP SSE), Multi-agent (next section), background completion windows (docs: `background_options.completion_window` `2h` or `8h` with `background: true` and no streaming, 30% and 40% below Standard on 6.3 Astra, 6.2, 6.1 Terra and 6 Luna; what a Flex 400 points to on 6.2 and later), image results from web search (`search_content_types: ['text', 'image']` and `image_settings` on the tool; with `include: ['web_search_call.results']` the call item lists `image_result` entries with `image_url`, `thumbnail_url`, `caption` and `source_website_url`, and the answer links the image; measured on 6 Luna). Not probed: mid-turn steering over WebSockets, misalignment monitoring (can stop a conversation for review), the `file_search`, `mcp`, `tool_search` and skills tools.

Programmatic tool calling, explicit prompt-cache controls and image detail `original` are on hold by the author: adopted only on his word.

Cache TTL (2026-10-20): `prompt_cache_options.ttl` is `30m` (default, 1.25x write) or `12h` (2.5x write); reads cost the same for both. GPT-5.6 and later on Responses; GPT-5.5 and `chat-latest` 400 `prompt_cache_options is not supported`, Chat Completions accepts only `30m`. Usage carries `input_tokens_details.cache_write_tokens_details` (`ttl_30m_tokens`, `ttl_12h_tokens`) on every response, with or without the option (2026-12-21). An invalid `ttl` is refused naming `30m` as the only value, while `12h` is accepted. Requests with and without the option do not share cache entries (GPT-6 Luna, both directions, reproduced): adopting it mid-conversation rewrites the prefix once. `30m` requests read `12h` entries.

## GPT-6.3 Astra additions

Accepted by `gpt-6.3-astra` and `gpt-6.3-astra-healthcare` only, on Responses; every other GPT-6.x id 400s (2026-12-11). Audio input and video are not adopted.

- Audio input: `{ type: 'input_audio', audio_url: 'data:audio/wav;base64,...' }` or `file_id` (wav, mp3, m4a, webm, ogg, raw pcm with `format`); 20 minutes per recording, 50 MiB inline, 64 MiB decoded per request; billed as 1,200 input tokens per minute (docs). Other models: 400 `Audio input is not supported by this model.` No `LLM_IF` for audio input exists yet.
- Video understanding: tool `{ type: 'video_read', execution: 'server' | 'client' }` (`execution` required; the declaration adds ~400 input tokens) plus an `input_video_reference` part (`file_id` of an uploaded MP4, or a client `video_id`). Output items `video_read_call`, and in client mode `video_metadata_call_output` and `video_read_call_output` (docs). No fee per read: frames and audio bill as input. Other models: 400 `The video tool is not supported by this model.`

## Persistent reasoning

Beta, no header; measured 2026-12-11 on `gpt-6.3-astra` unless marked docs. Supported inline (as built, below). It swaps the effort level for a time budget: the model keeps working, across hosted and client tool calls, until it answers or the deadline passes. With hosted tools only a turn is one long response; with function tools it spans several requests.

- Request: `reasoning.experimental.persistent.deadline: '24h'` (the only value) plus the hosted `{ type: 'clock' }` tool, and no `reasoning.effort`. Each rule is a 400: effort set, clock missing, clock without persistent, `truncation: 'auto'`. `reasoning.summary` and `context`, verbosity, `service_tier: 'fast'` (echoed `fast`), web search, code interpreter and function tools all work with it. Every other model 400s `This model does not support persistent reasoning.`; OpenRouter rejects the `clock` tool.
- Output items: `reasoning_deadline` (`deadline` in UTC, `reason`: `activated` | `turn_start` | `updated`), `current_time_reminder` after it and after every hosted tool call, `clock_call` and `clock_call_output` (the API answers the clock). On the stream each arrives as an `output_item.added`/`done` pair, no deltas.
- Cost and time: ~266 input tokens of scaffold per request. On the docs' 12-team scheduling prompt with code interpreter: 187 s, 10 code runs, 15.7K input and 10.5K output tokens, longest gap between events 10.6 s; the same prompt at `max` effort: 22 s, 2 runs, 2.3K and 1.4K tokens.
- Deadline (docs, not probed): a new turn after a final answer renews it (`turn_start`); tool results and mid-turn steering keep it. Expiry ends the response `incomplete` with `incomplete_details.reason: 'reasoning_deadline_exceeded'`; a tool result after it 400s unless followed by a `configuration_update` that sets persistent again. Steering (`response.steer`) is WebSocket-only. Background mode is recommended; queue time counts toward the deadline.

Conversation rules:

- It starts only on the first request: a history with any assistant turn 400s `Use a configuration_update to switch to persistent reasoning after the first request.`; user-only histories pass. No `configuration_update` placement switches it on, stateless or stored (over 20 request shapes): with the clock on the request the API answers `The hosted clock requires persistent reasoning.`, without it `Include a hosted clock`, and `additional_tools` rejects `clock`. The error names that path, so expect it to open; a replayed persistent `configuration_update` then needs its recorded `reasoning_deadline`.
- The first assistant turn's `reasoning_deadline` (`activated`) is the lock: with it in the history every later request needs persistent and the clock, on any model (6.2 Astra 400s the same way), and nothing turns it off (`persistent: null` and `experimental: null` are invalid types).
- That item is also all a replay needs: reminders, clock calls and later `turn_start` deadlines can be dropped or moved with nothing removed, and assistant turns from other models after it are accepted. Without it a persistent request 400s as a non-first request.
- The way out is dropping the deadline items: the request then succeeds at any effort on any model, and the API removes the reasoning that followed them (`prefix_mismatch`), so the model sees the visible transcript only.
- Same settings, all items in order: accepted, nothing removed, also into the Healthcare configuration.

As built:

- Parameter `llmVndOaiPersistent` (`24h`; unset is off) on GPT-6.3 Astra and its Healthcare configuration, shown as the top entry of the effort picker, with the effort value kept underneath. Its own parameter and not a value of `llmVndOaiEffort`: that enum is shared by 85 model specs across vendors and copied to OpenRouter, the Max override of the hosted build takes its last value as the maximum, and a build without the parameter falls back to the stored effort. The sweep `oai-persistent` records which models take it.
- Variant `gpt-6.3-astra::persistent` (GPT-6.3 Astra Persistent), hidden while the feature is in beta: the parameter pinned, no effort. Not on Azure (the parameter is dropped there) nor OpenRouter (not on its allowlist).
- Request: persistent in place of effort, `summary` and `context` as at any effort, the `clock` tool added whatever the tools policy.
- Stored: the reply's first `reasoning_deadline` item, whole, as `DMessageGenerator.upstreamMode`. Reminders and clock calls are parsed and dropped.
- Replay: a persistent request sends the oldest stored deadline item of the history back as it came, before the first assistant item; any other request sends none, which is how a chat leaves the mode: the API then removes the earlier reasoning, and the reply says so (the notice under "Reasoning continuity").
- No fallback, by decision: Persistent on a chat that started otherwise is sent, and the user reads the API's refusal, `The service answered HTTP 400. (Use a configuration_update to switch to persistent reasoning after the first request)`. The picker entry and the parameter say "new chats only".
- Transport: inline, on the server path and on CSF.

Built for a beta that will move (the field sits under `reasoning.experimental`; `reasoning.persistent` is an unknown parameter today):

- The wire shape is in one adapter branch and the wire types; the parameter and its value are ours, so a rename at GA touches no stored setting.
- The deadline item is validated for `type` and `id` only and stored whole: a field a later API version adds goes back with it. A renamed item type would still strand the chats that hold the old one.
- An item type the parser does not list is skipped in production ("Parser risks"), so a fifth timing item does not fail a reply.
- Live checks, since no test here can see the API change: the sweep `oai-persistent` (accepted, per model) and the protocol lab chain (`chain openai-responses persist --model gpt-6.3-astra --live`: turn 2 accepted, nothing removed).

Blocked, and by what:

| Blocked | By | Lifts when |
|---|---|---|
| Persistent on a chat that already has replies | OpenAI: the mode starts on the first request only, and its `configuration_update` path is circular (first conversation rule) | OpenAI opens that path; the adapter then sends the update item where the switch happens and replays it with its deadline |
| Any model but GPT-6.3 Astra and its Healthcare configuration | OpenAI: 400 `This model does not support persistent reasoning.` | a model gains it: the sweep shows it, the definition takes the parameter |
| A turn over 300 s through the server | Vercel's limit on the tRPC path ([AIX-transport-errors.md](AIX-transport-errors.md)); the 187 s sample uses 62% of it | CSF today; background mode after |
| Surviving a dropped connection, CSF included | OpenAI: a plain stream is not resumable; ours: background mode is not built | the background unit below |
| OpenRouter | its validator rejects the `clock` tool | OpenRouter lists it |
| Azure, Bedrock | not verified: no Azure key, and this AWS account is denied the OpenAI models | access to either |
| Leaving the mode with the reasoning kept | OpenAI: no off switch; without the deadline item the reasoning after it is removed (`prefix_mismatch`) | not expected |
| A deadline other than 24 h | OpenAI: `24h` is the only value | OpenAI adds values: the parameter's enum grows |
| Steering a running turn | OpenAI: `response.steer` is WebSocket only; AIX is HTTP SSE | not planned |
| A sign on the message that it ran in the mode, and its deadline | ours: not built | UI work |
| The picker entry in the chat side panel of the hosted build | ours: that panel has its own controls | after the rebase of `dev` |

Resuming a dropped stream (measured 2026-12-11, also the path for Pro mode on a dropped CSF connection). Not built:

- A plain stream is not resumable: after the connection drops, `GET /v1/responses/{id}` 404s for as long as polled (88 s), with `store: false` and with `store: true`. Read to its end with `store: true`, it is there as JSON, and a stream of it is refused (`This response cannot be streamed because it was not created with background=true.`).
- The response id is the only handle: it comes in the first event of the stream, in no header, and an API key cannot list responses. A connection lost before that event leaves nothing to resume. `enableResumability` sets only `store: true`, so it resumes nothing; the client never asks for it (`aix.client.ts`: "disabled until clearly working").
- `background: true` detaches the run from the connection: it completes after a drop, and `GET /v1/responses/{id}?stream=true&starting_after=<last sequence_number>` resumes at the next event. It works with `store: false` (kept roughly 10 minutes, docs), with persistent reasoning and with `reasoning.mode: 'pro'`; cancel and delete work.
- Reattach by stream, not by JSON: the resumed stream carries `encrypted_content` on reasoning items, the JSON GET refuses it (`Encrypted content cannot be requested for persisted responses.`), and stateless follow-ups need it.
- The unit: `background: true`, the response id and the last `sequence_number` kept as the `vnd.oai.responses` upstream handle, reattach by stream on a drop. One unit for persistent turns and Pro mode.
- Docs: time to first token can be higher in background mode, and queue time counts toward the persistent deadline.

Not probed: a plain SSE stream past 300 s, deadline renewal and expiry, background mode past the 10 minute retention, two deadline items in one reply (docs: the API repeats `activated` after compaction; the first is the one kept).

## Multi-agent

Beta (2026-09-29), not adopted.

- Request: `multi_agent: { enabled, max_concurrent_subagents }` (default 3) plus header `OpenAI-Beta: responses_multi_agent=v1`, which 400s when missing. Docs list GPT-6.1 Sol and GPT-5.6; GPT-6 Astra, Sol and Luna also accept it and spawn subagents. It 400s with `reasoning.summary`, which the adapter sends at every effort above `none`; docs add `max_tool_calls` and `/responses/compact`, and implicit server-side compaction per agent.
- Stream: three item types. `multi_agent_call` records a hosted action (`spawn_agent`, `send_message`, `followup_task`, `wait_agent`, `interrupt_agent`, `list_agents`), `multi_agent_call_output` its result, `agent_message` an encrypted message with `author` and `recipient`. Items and item-level events carry `agent.agent_name` (`/root`, `/root/<task>`). Items from different agents are open at the same time: subagent `message` items (phase `final_answer`) interleave their deltas with the root's.
- Usage: one aggregate `usage`, no per-agent split. The scaffold adds about 1.1K input tokens per request; a trivial two-subagent task billed 3.6K input.
- Replay: the full output replays with `store: false`, and the root recalls subagent names and results. Replaying multi-agent items without `multi_agent.enabled` 400s ("must remain enabled when continuing"), so one use locks the conversation in. Stripping history to root messages works, but the model then denies having used subagents.
- Adoption path: a per-model toggle on native OpenAI; the adapter adds the header and `multi_agent` and drops `reasoning.summary`; wiretypes add the three items and optional `agent`; the parser routes by `agent.agent_name` (root text and reasoning to the message, subagent text to a collapsed trace, hosted actions as placeholders) and allows concurrent open items; non-root items are stored opaquely on the message and replayed only while the toggle is on, otherwise stripped to root.

## Sign in with ChatGPT

Not adopted. Docs as of 2026-09-29; CORS measured.

- ChatGPT plan usage for open-source and locally hosted apps: PKCE OAuth with dynamic registration (`client_id=dynamic_agent_client` on first sign-in, the issued `oaiapp_...` id afterwards), a persisted `ext_agent_host_id` per host, no client secret, no partner key. Paid or remotely hosted apps go through OpenAI's interest form.
- The redirect must be `http://127.0.0.1:<port>/auth/callback`; only the port may vary, `localhost` is rejected. A hosted instance cannot receive it.
- Tokens: 1h access token, used as the bearer on `api.openai.com/v1/responses`; 30-day rotating refresh token. Docs require keeping tokens out of browser storage. The `auth.openai.com` token endpoint and `/v1/responses` both answer CORS preflight with `*`.
- Request contract: `store: false` and `stream: true` required. Rejected: `max_output_tokens`, `temperature`, `top_p`, `prompt_cache_retention`, `truncation`, `metadata`, `user`, `multi_agent`, `role: 'system'` message items, and the image generation, code interpreter, file search, computer use and hosted MCP tools. Function tools go in namespaces. `/v1/models` returns `models[]` with `slug`, `display_name`, `visibility` instead of `data[]`.
- Errors: admission failures return `{"detail": ...}` before the stream; plan errors use `subscription_sharing_*` codes, and a usage-limit error can arrive mid-stream as `response.failed`. Plus plans share one 5-hour limit across all apps.

## Parser risks

- An event type or an output item type the parser does not list is skipped in production and fails in development (`aixResilientUnknownValue`): a vendor adds both with a feature. A listed type with an unexpected shape still fails the stream. Not listed today: the multi-agent and `video_read` items, which AIX does not request.
- Two reasoning items with nothing in between store as two `ma` fragments when each carries its handle; items without `encrypted_content` still merge (R5 in [AIX-ingestion.md](AIX-ingestion.md)). Not observed: in 12 multi-step GPT-6 runs, tool calls or messages always separated them.
