# AIX TODO: next

This document contains inptus, requirements, roadmap items `[ ] -> [x]` for next pieces for AIX.
As with `AIX-TODO-errors.md` this is partially defined by the author, and largely added to by AI, so please let's validate the architecture and choices before we implement them, we do not want accumulation of hallucinations.

== what precedes was written by the author, what follows is added by AI ==

Inputs for planned AIX work other than error handling ([AIX-TODO-errors.md](AIX-TODO-errors.md)). One line per item; a larger item gets its own `AIX-TODO-*.md` page.
Subagents do not edit the `AIX-TODO-*.md` pages: they end their report with a "TODO inputs" list split into errors and next.

## Requests

- OpenAI: hosted-tool loops that outgrow the context window (#1211): [AIX-TODO-openai-context-compaction.md](AIX-TODO-openai-context-compaction.md)
- Sakana: every Fugu 400s on `max_output_tokens` below 16 (Namazu takes 1), and the `sakanaai` row of `_RSP_DIALECT_QUIRKS` has no `minOutputTokens`
- `tool_choice` `auto` on every dialect: measure how often each vendor skips the call under `auto` with the steering hint, for the four forced callers (diagram, auto UI, code fixup, attachment prompts), then switch
- Forced call with hosted tools on: xAI and Gemini keep web search and code execution, so the model can satisfy the forced call with a hosted tool and skip ours; Anthropic, OpenAI and OpenRouter drop them. Needs a probe
- Bedrock: Mantle uses the OpenAI dialect, so Kimi and DeepSeek get a forced call with thinking on, which the native dialects work around; a Claude 5.x model on Converse sends a forced call with no fallback. Needs a probe
- Gemini: continuation support (`requires_continuation` on Interactions, the `CONTINUATION` finish reason on generateContent); both are only read today
- Anthropic: the date in the system prompt rolls after an idle hour (`PROMPT_MIXER_CHAT_CLOCK`) and that send drops the previous reply's reasoning. With reasoning kept from every reply, the API then drops the same older blocks on each later turn: not sending them again stops the notice with the cache intact (one Opus 5.5 chain, to confirm on more models)
- Cache-prefix movers besides the date roll, not addressed: older assistant images are re-encoded at send; the Gemini search time filter (`_buildGoogleSearchConfig`) puts the current time, to the second, in `tools` on every request; `{{RenderHTML}}` renders desktop or mobile wording by device
- Anthropic: `thinking.display: 'summarized'` costs about 1 s of TTFT against `omitted` (Opus 5, effort low; adaptive with `omitted` starts as fast as thinking off); whether `display` becomes a per-model choice is undecided
- DeepSeek: its own web tools are unreliable next to client tools and absent on `deepseek-v4-pro` (vendor, 2026-11-27), so both get the standard search: re-probe, then list the two specs on pro and drop the swap in the adapter ([LLM-deepseek-messages.md](../LLM-deepseek-messages.md))
- OpenAI: no family gate on reasoning replay; across a family or generation switch the API drops the items silently ([LLM-openai-responses.md](../LLM-openai-responses.md), Reasoning continuity). A gate in the send path was proposed, not decided
- OpenAI on Chat Completions (compatible hosts): GPT-6 function tools 400 unless effort is `none` (at every effort on Astra and 6.1 Sol), and the adapter sends them anyway; a guard was proposed, not built
- Gemini: a request that ends on a model turn 400s on 3.5 Flash-Lite, 3.6 and later, and 4; the fix (append a synthetic user "Continue") is a product call
- Gemini 3+: an unsigned `functionCall` in the current tool turn 400s; no product path yet
- Unprobed: explicit `strict` on function tools on Meta AI, Azure and Bedrock Mantle; Gemini accepts `store: false`, whether it keeps a request out of the logs is unproven

## Responses

- Streaming updates: several streams per turn, a pace that follows the cost of an update, final updates through the pacer: [AIX-streaming-updates.md](AIX-streaming-updates.md), Future improvements
- Counts: Gemini searches are counted in queries, Google's own messages count calls (one call can carry several queries); the billing unit is unverified
- Counts: an OpenAI run that ends without its terminal event reports no searches or fetches (#1288 keeps its error text, not its counts)
- Open departures from the lossless rule are listed in [AIX-ingestion.md](../AIX-ingestion.md): a 0-byte Gemini file is skipped, a failed OpenAI image is stored as composed text, thinking is not replayed with thinking off on Haiku 5.x and Sonnet 5.x
- Meta AI: Spark's code fixup answers in text without calling; re-measure with the steering hint

## Model data

- Sakana's search fee is never priced: Fugu Max and Namazu count the calls in `usage.builtin_tools.<web_search|web_fetch>.calls`, which the Responses parser does not read
- Sakana Fugu's orchestration tokens are never counted: `orchestration_input_tokens`, `orchestration_input_cached_tokens` and `orchestration_output_tokens` sit outside `input_tokens`, `output_tokens` and `total_tokens`, and bill at the model's rates on Ultra and Cyber (Sakana's docs; OpenRouter folds them into its prompt tokens). On Ultra v1.1 and v2.0 the shown cost was 2 to 12 times too low. Max reports them when its web tools run; whether they bill there is undocumented. Left as a blind spot (2026-12-21), as each way tried was more machinery than it is worth: adding them in the Responses parser, on the path of every vendor; rewriting the event ahead of the parser; a companion fed by a regex on the event, which a tool definition naming the fields can fool
- OpenAI `tool_usage.image_gen` (the image tool's own token split) is not priced; it matters more on gpt-image-2.6
- The gpt-image-1-mini quality clamp is stale
- Arena scores in the definitions lag the snapshot quoted by the editorial picks

## From the tool_choice downgrade pass

- Sakana: every Fugu takes `tool_choice`, echoes it and ignores it (`required`, a named function and `none` change nothing on Fugu, Max v1.0 and v2.0, Ultra v2.0), so a forced call goes out as `required` without the steering hint; Namazu honors `required` and `none`. The quirk is per dialect, and the two families differ
- Mistral accepts a forced call now (`required` and `any` return 200); it goes out as `auto` with the hint because Mistral Small 4 writes the answer as text before a forced call, at times without ever calling. Re-check per model before switching it back
- Moonshot: the K3 exception matches `k3` and `kimi-k3*` only; the Kimi Code ids (`k3-256k`, `k3.1-pro`, `k3.1-pro-highspeed`) get the downgrade, and whether they accept a forced call is unprobed
- Anthropic keeps its own copy of the steering hint text; it could use the shared `AIX_FORCED_TOOLS_HINT_TEXT`
- `probe.scenarios.ts`: the line saying forced calls work on OpenAI, xAI, Gemini and Bedrock is unverified; the DeepSeek V4 line says thinking is always on, while the adapter turns it off under a forced call
