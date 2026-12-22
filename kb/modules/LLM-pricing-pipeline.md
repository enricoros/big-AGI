# LLM pricing pipeline

How a chat generation becomes a cost: price shape, usage parsing, metrics, the calculator, and the surfaces that show it. Updated 2026-09-03 (GPT-6 Astra, cache writes, tool fees, service tiers).

## Price shape

`chatPrice` on a model def (server `PricingChatGenerate_schema`, client `DPricingChatGenerate`), USD per 1M tokens:

```ts
chatPrice: {
  input: 10,                                   // uncached input; number | 'free' | [{ upTo, price }]
  output: 50,                                  // all output, reasoning included
  cache: { read: 1, write: 12.5, duration: 300 }, // write and duration optional
  tools: { webSearch: 10 },                    // $ per 1K calls, flat
}
```

Rules:
- One cache shape for every vendor. `write` absent means writes bill as plain input (Gemini implicit, DeepSeek, OpenAI before GPT-5.6). The former `cType` tag ('ant-bp' | 'oai-ac') is gone from the client types. The wire still carries it, derived by the server ('ant-bp' when writes are priced, else 'oai-ac') so clients built before this change keep working; current clients drop it on ingest. A persisted copy is inert and is replaced on the next re-list.
- Tiers: `[{ upTo: 272000, price }, { upTo: null, price }]` on any token class. The tier is chosen on the request's total input (uncached + cache read + cache write) and applies to every class of the request, output included. That is how OpenAI (>272K), Anthropic legacy 1M-beta and Gemini Pro (>200K) all bill.
- Per-call fees are flat: not tiered, not scaled by service-tier multipliers. The tokens a tool injects bill as input on top.
- Prices are per model, never ratios: cache reads are 0.1x input on most models but 0.025x on Fable 5.1.

Not modeled: Sakana's orchestration tokens ([AIX-TODO-next.md](aix/AIX-TODO-next.md)), Anthropic 1h cache writes (2x; the adapter only sends 5m breakpoints), image-generation and audio token classes, explicit-cache storage per hour, container time, Perplexity search fees (its reported cost covers them), xAI code execution calls and X search items (billed per post and profile fetched, not per call; its reported cost covers them), OpenRouter search fees per engine (the catalog's `web_search` price is the native engine's; Exa, Parallel and Perplexity differ, and the reported cost is exact).

## Usage parsing

Every parser fills the same particle (`AixWire_Particles.CGSelectMetrics`):

| Field | Meaning | OpenAI Responses | Anthropic | Gemini | xAI (Responses) |
|---|---|---|---|---|---|
| `TIn` | uncached input | `input_tokens` minus cached minus written | `input_tokens` (already exclusive) | `promptTokenCount + toolUsePromptTokenCount` minus cached | as OpenAI |
| `TCacheRead` | cache hits | `input_tokens_details.cached_tokens` | `cache_read_input_tokens` | `cachedContentTokenCount` | `cached_tokens` |
| `TCacheWrite` | cache writes | `input_tokens_details.cache_write_tokens` | `cache_creation_input_tokens` | never | never |
| `TOut`, `TOutR` | output, reasoning subset | `output_tokens`, `reasoning_tokens` | `output_tokens`, `thinking_tokens` | `candidatesTokenCount + thoughtsTokenCount` | as OpenAI |
| `nWebSearch` | billed searches | `tool_usage.web_search.num_requests` | `server_tool_use.web_search_requests` | queries of the `GOOGLE_SEARCH_WEB` tool calls (executed, billed per query on Gemini 3+; a repeated query counts again); without tool circulation, `groundingMetadata.webSearchQueries.length` (the queries used) | `server_side_tool_usage_details` web + X search |
| `nWebFetch` | fetches (count only, no per-call fee) | `web_search_call` output items with an `open_page` action (`tool_usage` counts searches only) | `server_tool_use.web_fetch_requests` | URLs of the `URL_CONTEXT` tool calls (every URL requested); without tool circulation, the `urlContextMetadata.urlMetadata` entries, one list per fetch step | - (`web_search_calls` already includes page opens) |
| `nCodeExec` | code executions (count only; containers bill by time) | `code_interpreter_call` output items (usage carries no count) | `server_tool_use` blocks named `code_execution`, `bash_code_execution`, `text_editor_code_execution` (usage carries no count) | `executableCode` parts | as OpenAI |
| `$xPrice` | served-tier multiplier | `service_tier`: default 1, flex 0.5, fast 2 (2.5 on GPT-5.5; `priority` is served as `fast`), ultrafast 6 | batch 0.5 x geo-us 1.1; absent when `speed: fast` | `usageMetadata.serviceTier`: flex/batch 0.5, priority 1.8 | `service_tier` |
| `$cReported` | exact charge, cents | - | - | - | `cost_in_usd_ticks` / 1e10 (OpenRouter `cost`, Perplexity `total_cost` on Chat Completions) |

DeepSeek on its Messages wire reads as the Anthropic column: `web_search_requests` and `web_fetch_requests` count the result blocks of its web tools, failed ones included, and the tools carry no fee.

Streaming specifics: OpenAI usage sits only on the terminal event, the tier already on `response.created`. Anthropic's `message_delta` carries the authoritative input side (server tool result tokens land there, not in `message_start`). Gemini usage is cumulative on every chunk; the cache count only on the last. Chat Completions mirrors the Responses fields under `prompt_tokens_details` / `completion_tokens_details`. Perplexity leaves its reasoning tokens out of `completion_tokens`: its companion adds them to `TOut`.

OpenRouter (Chat Completions) reports hosted calls in `usage.server_tool_use_details` only, never in the stream. `web_search_requests` are the searches, whoever runs them, calls refused by `max_uses` included. `tool_calls_executed` counts the calls OpenRouter runs itself, of any server tool (search, fetch, datetime, image generation), and none the provider runs natively. Fetches have no counter: they are `tool_calls_executed` minus the searches only when the request carried the fetch tool and no server tool other than search, which the dispatch tells the parser. Fetches the provider runs natively (Anthropic with Claude 5.x) are reported nowhere, the generation record included (`num_fetches` stays null). Its `cost` includes the engine fees.

No vendor reports container or run time. Anthropic bills code execution by container time and sends only `container { id, expires_at }` (the documented `server_tool_use.code_execution_requests` is not on the wire); OpenAI bills per container and sends only `container_id` on each call (several runs share one container); Gemini bills code execution as tokens.

Continuation turns (Anthropic `pause_turn`) are summed server-side: tokens, counts and durations add up across the chained requests. A call in flight at the pause is in the next request's usage, so the sum matches the calls made.

## Cost computation

Once, at finalization (`_finalizeLlmMetricsWithCosts` in `aix.client.ts`), stored on the message as `DMetricsChatGenerate_Md`. Nothing recomputes history.

```
$xPrice  = served tier ?? multiplier(request parameters)   // the echo wins; without one, what this request asked for
pricing  = model pricing * $xPrice                         // both from llmChatPricing_multipliedFromParams
tier     = TIn + TCacheRead + TCacheWrite
$cIn     = TIn * input[tier]
$cCacheR = TCacheRead * cache.read[tier]
$cCacheW = TCacheWrite * (cache.write ?? input)[tier]   // absent write inside a priced cache block = input rate
$cOut    = TOut * output[tier]
$cTools  = nWebSearch * tools.webSearch / 1000
$c       = sum, in cents (4 decimals)
$cdCache = (TIn+TCacheRead+TCacheWrite) * input[tier] - ($cIn + $cCacheR + $cCacheW)   // negative on cold GPT-5.6+ prompts; only when every cache class is priced
```

Unknown prices are the norm (dynamic vendors, OpenRouter rows without cache prices, tier gaps): a class with no price contributes nothing to `$c`, emits no breakdown key, and sets `$code: 'partial-price'`. Never an invented rate. Unknown input or output price: no `$c` at all.

`$cReported` wins over `$c` for the headline and the service totals; `$c` stays as the estimate for reconciliation.

The stored `$xPrice` is the multiplier `$c` was computed at, whether served or requested, so every multiplied estimate names its tier. Stored only with a `$c`, and only when not 1. The tooltip shows it on the line that shows `$c`: the headline, or the estimate footnote when a billed cost took the headline.

The requested multiplier is read from the parameter values the request was built with, not from the model's stored ones: a persona, a chat or a call can replace them.

Parameter-side multipliers predict the tier before the response. The parameter definition's `enumXPrice` (registry) is the rate of a value on every model (`llmVndOaiServiceTier` flex 0.5 / fast 2 / ultrafast 6, `llmVndAntInfSpeed` fast 2x or 6x); a model's parameter spec layers its own rates for some values over it with `enumOverlayXPrice`, and the values it does not list keep the definition's rate (Fast 2.5x on GPT-5.5, Ultrafast 3x on GPT-6.2 while its promotion runs, both also measured through OpenRouter). OpenRouter borrows the OpenAI specs, so it inherits them. One lookup (`llmChatPricing_enumValueMultiplier`) serves the estimates before a send (composer, model options, Auto ranking), the editor's tier labels, and the finalizer. The echo corrects a downgrade. The parameter side also stands in where no echo carries a rate: Anthropic echoes `speed: fast` without one (the rate is per model, held by the parameter value), and the Chat Completions tier echo is not parsed.

Open: the per-model OpenAI rates sit twice, in the model defs (request side) and as model-id branches in the OpenAI Responses parser (served side), which must change together. `LLM-pricing-direction.md` moves the rates to the model's card with the served tier as a tag.
- Service-level multipliers (Anthropic US residency, 1.1x) come from the echo alone: never predicted, and dropped under a served fast, where the parser confirms nothing.

## Surfaces

- Message tooltip (`dMessageUtils.tsx`): tokens incl. searches, headline cost, cache savings or surcharge, tier multiplier, cost by class when cache or tools are in play.
- Composer preview (`TokenTooltip.tsx`): input, max output, and the cold-prompt cache write cost on write-surcharge models.
- Service totals (`store-metrics`): cost and cache delta per service.
- Model options modal: cache read/write/duration string.
- Server analytics: token breakdown only, never cost.

## Persistence

- Model pricing: `app-models` localStorage, no version bump. A def-file change rolls the vendor's defs bucket and clients re-list, which replaces the persisted pricing.
- Message metrics: additive optional fields only (`$cIn`, `$cCacheR`, `$cCacheW`, `$cOut`, `$cTools`, `$xPrice`, `nWebSearch`, `nWebFetch`, `nCodeExec`); older messages lack them.
- Message tooltip: hosted tool counts on their own "Tools:" row, so the Tokens line stays one line.

## Verification

The AIX protocol lab (`tools/develop/aix-protocol-lab`) replays real streams through the production parsers; check the `set-metrics` particle against the wire usage. `src/modules/aix/server/dispatch/chatGenerate/chatGenerate.replay.test.ts` does the same in `npm test` over the captures in `tools/data/aix-replay`: token totals against the vendor's usage on every capture, and the hosted tool counts of the table above, one row per capture. Verified 2026-09-03 on GPT-5.6 Luna (cache writes, searches, tier), Anthropic Haiku (delta input, searches), Gemini Flash-Lite (grounding queries, tier).
Verified 2026-09-04 on GPT-6 Astra through the same pipeline, app cost equal to the hand calculation on every run: the 272K tier switch on total input (198K vs 297K cold), cache writes at 1.25x in both tiers, cached replays read at the tier of the current request (a 198K cached prefix reads at the >272K rate once the conversation grows past 272K), and prefix caching survives the boundary. Caveat: the cache extends at item boundaries only - a longer text inside the same message part rewrites the whole prompt.
