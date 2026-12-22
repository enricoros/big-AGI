import * as z from 'zod/v4';

import { wireKnownShapeError } from './wiretypes.resilience';


const hotFixAntShipNoEmptyTextBlocks = true; // Replace empty text blocks with a newline


/**
 * See the latest Anthropic Typescript definitions on:
 * - https://github.com/anthropics/anthropic-sdk-typescript/blob/main/src/resources/messages/messages.ts
 * For the latest Beta flags:
 * - https://raw.githubusercontent.com/anthropics/anthropic-sdk-typescript/refs/heads/main/src/resources/beta/beta.ts
 * - or blame: https://github.com/anthropics/anthropic-sdk-python/blame/main/src/anthropic/types/anthropic_beta_param.py
 *
 * ## Updates
 *
 * ### 2026-12-21 - API Sync: Claude Opus 5.6 / Sonnet 5.6 (launch-verified live)
 * - Models: claude-opus-5-6, claude-sonnet-5-6 - Opus 5.5's surface: thinking 'disabled' / 'enabled' / 'between_tools' 400 (Sonnet 5.6
 *   too, unlike Sonnet 5.5), forced tool_choice 400, temperature != 1 / top_p != 0.99 / top_k / prefill / speed 400. Same tokenizer
 *   (count_tokens equal to Opus 5.5). No wire changes.
 * - Stream: with display 'summarized' a thinking block's summary arrives in one thinking_delta when the thinking ends, after an empty
 *   thinking_delta about every second (Opus 5.5 streams it).
 * - Preserved thinking (probed): as Fable 5.2, the prefix check 400s on every account when `block_binding` is unset, also when `thinking`
 *   is omitted; 'drop_block' succeeds and lists the drops. Opus 5.6 reads Sonnet 5.6 blocks, not the reverse; Opus 5.5 and Fable 5.2
 *   drop the blocks of both with 'model_binding_mismatch', Sonnet 5.5 those of Sonnet 5.6.
 * - Response.stop_reason (docs): 'schema_enforcement_failed' on the 5.6 models with structured outputs or strict tools - the output never
 *   matched the schema, and its tool calls must not run. Not parsed: no caller sets either; it would read as an unknown stop reason.
 * - NOT adopted (beta): thinking titles (`thinking.display: 'titles'`, thinking-display-titles-2026-12-01), async tools (`wait_20261101`,
 *   tool_result `status: 'running'`).
 * - Models API: `lifecycle`, `deprecated_at`, `retires_at`, `capabilities.async_tools` (2026-12-09) and
 *   `capabilities.thinking.types.between_tools` - parsed in llms anthropic.models.ts.
 *
 * ### 2026-11-09 - API Sync: Claude Fable 5.2 / Mythos 5.2 (launch-verified live)
 * - Models: claude-fable-5-2 - Fable 5.1's surface at $8/$40: thinking 'disabled' / 'enabled' / 'between_tools' 400, forced tool_choice 400,
 *   temperature != 1 / top_p / top_k / prefill 400. Same tokenizer (count_tokens equal to Fable 5.1 and Opus 5.5). No wire changes.
 * - Request.speed: 'fast' accepted on Fable 5.2 with or without the beta header (`usage.speed: 'fast'`); Fable 5.1 400s it.
 * - Preserved thinking (probed): the prefix check now 400s on every account when `block_binding` is unset ('The block is bound to a different
 *   conversation'); with 'drop_block' the request succeeds and lists the drops. Fable 5.2 blocks sent to Opus 5.5 or Fable 5.1 are dropped
 *   with 'model_binding_mismatch'; Opus 5.5 and Fable 5.1 blocks replay on Fable 5.2.
 *
 * ### 2026-10-07 - API Sync: Claude Haiku 5.5 (launch-verified live)
 * - Models: claude-haiku-5-5 - Opus 5's thinking shape: adaptive on by default, 'disabled' at effort <= 'high' only (xhigh/max 400);
 *   'enabled' (budget_tokens) and 'between_tools' 400; 'block_binding' 400 alongside 'disabled'. Forced tool_choice works (200, no
 *   thinking block), unlike Sonnet/Opus 5.5. temperature != 1 / top_p != 0.99 / top_k / prefill / speed 400, computer_20250124 400.
 *   Same tokenizer as Sonnet 5.5 (count_tokens equal). No wire changes.
 * - Preserved thinking (docs): Haiku 5.5 blocks are account-bound, readable by Sonnet 5.5 and Opus 5.5; Opus 5.5 now also reads
 *   Sonnet 5.5 blocks (Claude API and Google Cloud). The API drops what a model can't read; AIX keeps no replay table.
 * - Models API: `line` (2026-10-01), `capabilities.thinking.types.disabled` (2026-10-05), `capabilities.server_tools` (2026-10-06) -
 *   parsed in llms anthropic.models.ts.
 *
 * ### 2026-09-28 - API Sync: Claude Sonnet 5.5 (launch-verified live)
 * - Request.thinking: added `{ type: 'between_tools' }` - Sonnet 5.5's thinking-off ('disabled' and 'enabled' 400). Legal at effort
 *   <= 'high' (xhigh/max 400 'not supported when thinking is disabled'); 'display' and 'block_binding' 400 alongside it.
 * - Models: claude-sonnet-5-5 - forced tool_choice 400 (Fable 5.1 wording; both adapters' downgrades now cover it), temperature != 1 /
 *   top_p / prefill / speed 400. Same tokenizer as Sonnet 5 (count_tokens within 0.2%).
 * - Preserved thinking (docs): Sonnet 5.5 reads Sonnet 5 / Opus 4.8 / Haiku 4.5 and older blocks, not Opus 5.x / Fable / Mythos; no
 *   other model reads Sonnet 5.5 blocks, and they are bound to the producing account (dropped elsewhere, request succeeds).
 *
 * ### 2026-09-22 - API Sync: Claude Opus 5.5 (launch-verified live)
 * - Models: claude-opus-5-5 - Fable 5.1's surface at $4/$20: thinking.disabled/enabled 400 (at every effort, unlike Opus 5), forced
 *   tool_choice 400 (same wording as Fable 5.1; both adapters' downgrades now cover it), computer_20251124 400 (toolset only).
 *   No wire changes: usage.output_tokens_details, input_transformations (incl. 'thinking_mismatch_allowed', same fields) already parsed.
 * - Preserved thinking (probed): Opus 5.5 blocks replay on Opus 5.5 and Fable 5.1, dropped with 'model_binding_mismatch' elsewhere.
 * - NOT adopted (beta): tools defined inside mid-conversation system messages (inline-tools-2026-09-15, mcp-client-2026-09-15).
 *
 * ### 2026-09-21 - Doc sync: refusal category rename, prefix-mismatch attribution fix
 * - StopDetails.category: 'military_weapons' (2026-06-30 sync) replaced by 'general_harms' in current docs - comment-only,
 *   the `.or(z.string())` fallback already accepted any value.
 * - Preserved thinking (`preserved-thinking` doc, read in full): confirmed the vendor's `reason: 'prefix_binding_mismatch'`
 *   fires identically for an edited/deleted message, a changed tool list, or a changed system prompt - live-verified with
 *   isolated probes (tool toggle alone, and a system-prompt-only change, both with zero message edits, both produced the
 *   same reason). The parser's client-facing copy previously asserted 'History edited' unconditionally; renamed the cause
 *   to 'prefix-changed' and reworded the notice to not claim a specific cause the vendor doesn't actually report.
 *
 * ### 2026-09-01 - API Sync: Claude Fable 5.1 / Mythos 5.1 (launch-verified live)
 * - Request.thinking: added `block_binding.prefix_mismatch_behavior` ('error'|'drop_block'; beta thinking-binding-controls-2026-08-01).
 *   Preserved thinking: Fable 5.1 blocks replay only on Fable/Mythos 5.1+ (older models drop them, unbilled) and, for accounts
 *   created >= 2026-08-31, only against an unchanged system/tools/history prefix (400 otherwise). The adapter sends 'drop_block' on
 *   every thinking request and relays the drops to the client as 'vnt' void-notice particles (one per reason).
 * - Response: added `input_transformations` ([{ type: 'thinking_dropped', path, reason }], header-gated; on message_start when streaming)
 * - Models: claude-fable-5-1 / claude-mythos-5-1 - Fable 5's surface; forced tool_choice still 400 (reworded), the adapter's downgrade covers '-5-1'
 * - Request.thinking.display: added 'updates' (beta thinking-display-updates-2026-08-18) - progress lines only; not sent, 'summarized' includes them
 * - NOT adopted (beta): per-message effort (mid-conversation-output-config-2026-07-01), turn-scoped system messages (mid-conversation-system-clear-at-2026-08-21)
 *
 * ### 2026-06-30 - API Sync: new tool versions, refusal categories, Sonnet 5 verified
 * - Tools: Added web_search_20260318 / web_fetch_20260318 (GA, 2026-06-11) - adds `response_inclusion` ('full'|'excluded')
 *   to drop the nested search/fetch call+result pair from the response once consumed by a completed code-execution call
 *   (dynamic filtering). Wired as the new default for the dynamic-filtering path (replacing _20260209); `response_inclusion`
 *   left unset (defaults to 'full') - this is purely the version bump, no behavior change.
 * - StopDetails.category: added 'frontier_llm', 'military_weapons' (current docs list these alongside 'cyber'/'bio'/'reasoning_extraction')
 * - Verified empirically against the live API: Claude Sonnet 5 (launched 2026-06-29) breaking changes (temperature/top_p/top_k
 *   rejected, manual thinking budget rejected, but thinking.disabled and forced tool_choice both OK unlike Fable/Mythos 5) -
 *   existing adapter logic already handles all of these correctly via LLM_IF_NoTemperature + per-model thinking-budget plumbing.
 * - NOT adopted (tracked in anthropic.parser.ts top comment): mid-conversation system messages (role: 'system', Opus 4.8
 *   only, GA 2026-05-28) - appends operator-priority instructions mid-`messages` without invalidating the cached prefix.
 *
 * ### 2026-06-09 - API Sync: Claude Fable 5 / Mythos 5, forward-compatible parsing
 * - StopDetails.category: added 'reasoning_extraction' (Fable 5 ToS classifier for reverse engineering / output duplication)
 * - StopDetails: added `recommended_model` (suggested retry model when a server-side fallback could not run)
 * - StopReason: tolerant parsing - future values (e.g. 'compaction' from the compact-2026-01-12 beta) must not kill the stream
 * - ContentBlockOutput: resilient parsing of unknown/future block types ('fallback', 'compaction', 'advisor_tool_result', 'connector_text' - all beta-gated as of today)
 * - event_ContentBlockDelta: resilient parsing of unknown delta types (e.g. 'compaction_delta')
 * - WebFetchToolResultError: added 'url_not_in_prior_context' error code
 * - Models: claude-fable-5 / claude-mythos-5 are adaptive-thinking-only ('enabled'/'disabled' return 400, no prefill, display defaults 'omitted') - coerced in the adapter
 * - Fable/Mythos 5 tool calling (empirical, 14-case matrix): auto/parallel/disable_parallel/chaining/error-retry/streaming all OK; forced
 *   tool_choice ('any'/'tool') returns 400 at the model level - the adapter downgrades to 'auto' + a system hint (empirically equivalent);
 *   'none' with tools returns 200 with EMPTY content (big-AGI never sends 'none'); thinking blocks may be replayed verbatim OR stripped
 *   (no signature enforcement on replay - we keep replaying them per the documented contract)
 * - NOT adopted (beta): `fallbacks` param (server-side-fallback-2026-06-01), advisor tool, compaction, cache diagnostics, task budgets, mid-conversation system messages (role: 'system')
 *
 * ### 2026-05-28 - API Sync: reasoning token breakdown
 * - Response.usage + event_MessageDelta.usage: added `output_tokens_details` ({ thinking_tokens }) - subset of output_tokens, surfaced as the TOutR metric (like OpenAI/Gemini)
 *
 * ### 2026-04-24 - API Sync: stop_details for structured refusals
 * - Response: added `stop_details` ({ type: 'refusal', category: 'cyber'|'bio'|null, explanation: string|null })
 * - event_MessageDelta.delta: added `stop_details` (arrives alongside stop_reason in streaming)
 *
 * ### 2026-03-21 - API Sync: GA tool versions, thinking display, caller updates, cache_control
 * - Tools: Added web_search_20260209 (GA), web_fetch_20260209/20260309 (GA), code_execution_20260120 (GA REPL)
 * - Request: Added top-level `cache_control` for automatic caching (Feb 2026)
 * - Request.thinking: Added `display` field ("summarized"|"omitted") for adaptive/enabled thinking (Mar 2026)
 * - ToolUseBlock/ServerToolUseBlock.caller: Added `code_execution_20260120` caller type
 * - ServerToolUseBlock: Added `caller` field (same shape as ToolUseBlock.caller)
 * - event_MessageDelta.delta: Added `container` field for container state updates
 *
 * ### 2026-02-06 - API Sync: output_config.format, inference_geo, eager_input_streaming
 * - Request: deprecated top-level `output_format`, moved to `output_config.format` (GA: 2026-01-29)
 * - Request: added `inference_geo` for region-of-availability inference routing
 * - Response.usage: added `inference_geo` field
 * - CustomToolDefinition: added `eager_input_streaming` for fine-grained tool input streaming
 * - WebSearchToolResultError: added `request_too_large` error code
 *
 * ### 2025-11-24 - Programmatic Tool Calling (Beta: advanced-tool-use-2025-11-20)
 * - ToolUseBlock: added 'caller' field to indicate direct vs programmatic invocation
 * - CustomToolDefinition: added 'allowed_callers' field to restrict tool invocation contexts
 * - CustomToolDefinition: added 'input_examples' field for improved accuracy
 * - New ToolUseCaller_schema for discriminating caller types
 *
 * ### 2025-10-17 - MAJOR: Server Tools & 2025 API Additions
 * - ContentBlockOutput: added 9 new server tool response block types
 * - ToolDefinition: added 9 new 2025 tool types (web_search, web_fetch, memory, code_execution, etc.)
 * - Aligned all block types with official OpenAPI spec
 * - Unified common blocks (TextBlock, ThinkingBlock, RedactedThinkingBlock, Citations)
 * - Separated input-only blocks with _I suffix (ImageBlock, DocumentBlock, SearchResultBlock, ToolResultBlock)
 * - Note: cache_control is input-only and never appears in response blocks
 *
 * ### 2024-10-22
 * - ToolDefinition: added 'cache_control' and 'type' fields
 * - Request.tool_choice: added 'disable_parallel_tool_use'
 * - Request.messages: removed refine() as the sequence can now be not-alternating and starting from non-user
 *
 */
export namespace AnthropicWire_Blocks {

  /// Common Schemas

  export const _CacheControl_schema = z.object({
    type: z.literal('ephemeral'),
    ttl: z.union([z.enum(['5m', '1h']), z.string()]).optional(), // default: '5m',
  });

  /**
   * Base schema for blocks that can have cache_control.
   * Note: cache_control is INPUT-ONLY and never appears in response blocks.
   */
  const _CommonBlock_schema = z.object({
    cache_control: _CacheControl_schema.optional(),
  });

  /** Citations schema used in both input and output. Output includes a file_id field for document citations, which input will omit. */
  export const _TextBlockCitations_schema = z.discriminatedUnion('type', [
    // PDF citation (page location)
    z.object({
      type: z.literal('page_location'),
      cited_text: z.string(),
      document_index: z.number(),
      document_title: z.string().nullish(),
      start_page_number: z.number(),
      end_page_number: z.number(),
      file_id: z.string().nullish(), // Present in response only
    }),
    // Plain text citation (character location)
    z.object({
      type: z.literal('char_location'),
      cited_text: z.string(),
      document_index: z.number(),
      document_title: z.string().nullish(),
      start_char_index: z.number(),
      end_char_index: z.number(),
      file_id: z.string().nullish(), // Present in response only
    }),
    // Content block citation (content document results)
    z.object({
      type: z.literal('content_block_location'),
      cited_text: z.string(),
      document_index: z.number(),
      document_title: z.string().nullish(),
      start_block_index: z.number(),
      end_block_index: z.number(),
      file_id: z.string().nullish(), // Present in response only
    }),
    // Web search result citation - produced by the hosted web_search tool
    z.object({
      type: z.literal('web_search_result_location'),
      cited_text: z.string(),
      encrypted_index: z.string(),
      title: z.string().nullish(), // max len: 512
      url: z.string(),
    }),
    // Search result citation
    z.object({
      type: z.literal('search_result_location'),
      cited_text: z.string(),
      search_result_index: z.number(),
      source: z.string(),
      title: z.string().nullish(),
      start_block_index: z.number(),
      end_block_index: z.number(),
    }),
  ]);


  /// Common Blocks (used in both input and output)

  /** TextBlock - Used in both input and output. Different min/max length, and no cache_control on output, but too important to split */
  export const TextBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('text'),
    text: z.string(), // minLength is 1 for requests, 0 for responses. max for responses is 5000000 - we keep this forward compatible
    // Kept as sent, of any type: a cited block is echoed back with its citations, and one the vendor adds must not fail
    // the block. Read a citation through _TextBlockCitations_schema
    citations: z.array(z.unknown()).nullish(), // nullish is okay for I/O
  });

  export const ThinkingBlock_schema = z.object({
    type: z.literal('thinking'),
    thinking: z.string(),
    signature: z.string().optional(),
  });

  export const RedactedThinkingBlock_schema = z.object({
    type: z.literal('redacted_thinking'),
    data: z.string(),
  });

  /**
   * [Anthropic, 2025-11-24] Programmatic Tool Calling
   * Indicates how a tool was invoked - direct by model, or programmatically from code execution.
   */
  const _ToolUseCaller_schema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('direct') }),
    z.object({
      type: z.enum(['code_execution_20250825', 'code_execution_20260120']),
      tool_id: z.string(), // ref the server_tool_use (code_execution) that made this call
    }),
  ]);

  export const ToolUseBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('tool_use'),
    id: z.string(),
    name: z.string(), // length: 1-64
    /**
     * Formally an 'object', but relaxed for robust parsing, and code-enforced.
     * 2026-03-23: Anthropic seems to actually want a dictionary here, in case by mistake we pass strings.
     *             We first found this while implementing the Anthropic Continuation logic (see chatGenerate.continuation.ts)
     */
    input: z.any(),
    caller: _ToolUseCaller_schema.optional(),
  });


  /// Input-Only Blocks

  /** ImageBlock - INPUT ONLY. Never appears in output content blocks. */
  export const ImageBlock_I_schema = _CommonBlock_schema.extend({
    type: z.literal('image'),
    source: z.discriminatedUnion('type', [
      z.object({
        type: z.literal('base64'),
        media_type: z.enum(['image/jpeg', 'image/png', 'image/gif', 'image/webp']),
        data: z.string(),
      }),
      z.object({
        type: z.literal('url'),
        url: z.string(),
      }),
      z.object({
        type: z.literal('file'),
        file_id: z.string(),
      }),
    ]),
  });

  /**
   * DocumentBlock - INPUT ONLY as a top-level content block.
   * NOTE: some Output Content Blocks include this same 'document' structure in their fields (e.g. WebFetchToolResultBlock),
   *       but it's not per se a top-level output content block.
   * NOTE2: in WebFetchToolResultBlock, .context is absent, and source is either Base64PDFSource or PlainTextSource only.
   */
  export const DocumentBlock_I_schema = _CommonBlock_schema.extend({
    type: z.literal('document'),
    title: z.string().nullish(), // length: 1-500
    context: z.string().nullish(), // length: 1+ -- NOT present within WebFetchToolResultBlock.content[number].content
    citations: z.object({ enabled: z.boolean() }).optional(),
    source: z.discriminatedUnion('type', [
      // Base64PDFSource
      z.object({
        type: z.literal('base64'),
        media_type: z.enum(['application/pdf']),
        data: z.string(),
      }),
      // PlainTextSource
      z.object({
        type: z.literal('text'),
        media_type: z.enum(['text/plain']),
        data: z.string(),
      }),
      // ContentBlockSource
      z.object({
        type: z.literal('content'),
        content: z.union([
          z.string(),
          z.array(z.union([z.lazy(() => TextBlock_schema), z.lazy(() => ImageBlock_I_schema)])),
        ]),
      }),
      z.object({
        type: z.literal('url'),
        url: z.string(),
      }),
      z.object({
        type: z.literal('file'),
        file_id: z.string(),
      }),
    ]),
  });

  /** SearchResultBlock - INPUT ONLY. Never appears in output content blocks. */
  export const SearchResultBlock_I_schema = _CommonBlock_schema.extend({
    type: z.literal('search_result'),
    source: z.string(),
    title: z.string(),
    content: z.array(TextBlock_schema),
    citations: z.object({ enabled: z.boolean() }).optional(),
  });

  /** ToolResultBlock - INPUT ONLY. Never appears in output content blocks. (That's why ServerToolUse exists) */
  export const ToolResultBlock_I_schema = _CommonBlock_schema.extend({
    type: z.literal('tool_result'),
    tool_use_id: z.string(),
    content: z.union([
      z.string(),
      z.array(z.union([TextBlock_schema, ImageBlock_I_schema, SearchResultBlock_I_schema, DocumentBlock_I_schema])),
    ]).optional(),
    is_error: z.boolean().optional(), // default: false
  });


  /// Server Tool Result Blocks (used in both input and output)

  /**
   * ServerToolUseBlock - Server-side tool invocation
   * Note: Beta headers may be required for some tools - check AnthropicBetaParam for current requirements
   */
  export const ServerToolUseBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('server_tool_use'),
    id: z.string(), // .regex(/^srvtoolu_[a-zA-Z0-9_]+$/),
    name: z.union([
      z.enum([
        'web_search',
        'web_fetch',
        'code_execution',
        'bash_code_execution', // sub-tool of 'code_execution'
        'text_editor_code_execution', // sub-tool of 'code_execution'
        'tool_search_tool_regex', // Tool Search Tool - regex variant
        'tool_search_tool_bm25', // Tool Search Tool - BM25 (natural text) variant
      ]),
      z.string(), // forward-compatibility parsing
    ]),
    /**
     * Kept as received, like ToolUseBlock_schema.input: an object schema drops the keys it does not list, and a non-streaming
     * response then loses them (the editor's path and file_text, the search tools' limit, web_fetch's use_cache).
     * Readers go through ServerToolUseInput_schemas, below.
     */
    input: z.any(),
    caller: _ToolUseCaller_schema.optional(),
    kind: z.string().optional(), // [DeepSeek Messages] which capability made the call: search | deep_search | read_link | image_search | deep_image_search
  });

  /**
   * The inputs of the known server tools, for the code that reads them: the block's `input` stays as received (above).
   * Each lists the fields we show; a field that is missing or of another type reads as undefined, never as a parse failure.
   * Also on the wire, not read: `limit` (the search tools' result cap, 1-10000, default 5), `use_cache` (web_fetch, the model's per-call cache bypass).
   */
  const _inputText_schema = z.string().optional().catch(undefined);
  export const ServerToolUseInput_schemas = {
    web_search: z.object({ query: _inputText_schema }),
    web_fetch: z.object({ url: _inputText_schema }),
    code_execution: z.object({ code: _inputText_schema }),
    bash_code_execution: z.object({ command: _inputText_schema }),
    text_editor_code_execution: z.object({
      command: _inputText_schema, // 'create' | 'view' | 'str_replace' | 'insert' | 'undo_edit'
      path: _inputText_schema,
      file_text: _inputText_schema, // create
      old_str: _inputText_schema, // str_replace
      new_str: _inputText_schema, // str_replace
      insert_text: _inputText_schema, // insert
      view_range: z.unknown().optional(), // view
    }),
    tool_search_tool_regex: z.object({ pattern: _inputText_schema }),
    tool_search_tool_bm25: z.object({ query: _inputText_schema }),
  } as const;

  export const WebSearchToolResultBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('web_search_tool_result'),
    tool_use_id: z.string(),
    content: z.union([
      z.array(z.object({
        type: z.literal('web_search_result'),
        encrypted_content: z.string(),
        title: z.string(),
        url: z.string(),
        page_age: z.string().nullish(),
        // [DeepSeek Messages] for display: the result card, and the image's own address on an image search
        snippet: z.string().nullish(),
        site_name: z.string().nullish(),
        site_icon: z.string().nullish(),
        image_url: z.string().nullish(),
      })),
      z.object({
        type: z.literal('web_search_tool_result_error'),
        error_code: z.union([
          z.enum(['invalid_tool_input', 'unavailable', 'max_uses_exceeded', 'too_many_requests', 'query_too_long', 'request_too_large']),
          z.string(), // forward-compatibility
        ]),
      }),
      // [DeepSeek Messages] a failed search is documented as the error inside an array (not seen live)
      z.tuple([z.object({ type: z.literal('web_search_tool_result_error'), error_code: z.string() })]),
    ]),
    caller: _ToolUseCaller_schema.optional(),
    kind: z.string().optional(), // [DeepSeek Messages] as on its server_tool_use
  });

  export const WebFetchToolResultBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('web_fetch_tool_result'),
    tool_use_id: z.string(),
    content: z.union([
      z.object({
        type: z.literal('web_fetch_result'),
        url: z.string(),
        retrieved_at: z.string().nullish(),
        published_at: z.string().nullish(), // [DeepSeek Messages] the page's date: RFC 3339 on a page opened by a search, as found on the page for a link read
        content: DocumentBlock_I_schema,
      }),
      z.object({
        type: z.literal('web_fetch_tool_result_error'),
        error_code: z.enum(['invalid_tool_input', 'url_too_long', 'url_not_allowed', 'url_not_in_prior_context', 'url_not_accessible', 'unsupported_content_type', 'too_many_requests', 'max_uses_exceeded', 'unavailable'])
          .or(z.string()), // forward-compatibility
      }),
    ]),
    caller: _ToolUseCaller_schema.optional(),
    // [DeepSeek Messages] `signature` is the page a link read brought in, encrypted: sent back, it restores the page in later turns. Not stored yet
    kind: z.string().optional(),
    signature: z.string().optional(),
  });

  const _CodeExecutionOutputBlock_schema = z.object({
    type: z.literal('code_execution_output'),
    file_id: z.string(),
  });

  export const CodeExecutionToolResultBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('code_execution_tool_result'),
    tool_use_id: z.string(),
    content: z.union([
      z.object({
        type: z.literal('code_execution_result'),
        stdout: z.string(),
        stderr: z.string(),
        return_code: z.number(),
        content: z.array(_CodeExecutionOutputBlock_schema),
        // abort_reason: z.string().nullish(), // seen as null in responses, but undocumented - revisit if non-null values appear
      }),
      // Encrypted variant - used when code execution is combined with programmatic tool calling + web_search
      z.object({
        type: z.literal('encrypted_code_execution_result'),
        encrypted_stdout: z.string(),
        stderr: z.string(),
        return_code: z.number(),
        content: z.array(_CodeExecutionOutputBlock_schema),
        // abort_reason: z.string().nullish(), // seen as null in responses, but undocumented - revisit if non-null values appear
      }),
      z.object({
        type: z.literal('code_execution_tool_result_error'),
        error_code: z.string(),
      }),
    ]),
  });

  const _BashCodeExecutionOutputBlock_schema = z.object({
    type: z.literal('bash_code_execution_output'),
    file_id: z.string(),
  });

  export const BashCodeExecutionToolResultBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('bash_code_execution_tool_result'),
    tool_use_id: z.string(),
    content: z.union([
      z.object({
        type: z.literal('bash_code_execution_result'),
        stdout: z.string(),
        stderr: z.string(),
        return_code: z.number(),
        content: z.array(_BashCodeExecutionOutputBlock_schema),
      }),
      z.object({
        type: z.literal('bash_code_execution_tool_result_error'),
        error_code: z.string(),
      }),
    ]),
  });

  export const TextEditorCodeExecutionToolResultBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('text_editor_code_execution_tool_result'),
    tool_use_id: z.string(),
    content: z.union([
      z.object({
        type: z.literal('text_editor_code_execution_view_result'),
        file_type: z.enum(['text', 'image', 'pdf']),
        content: z.string(),
        start_line: z.number().nullish(),
        num_lines: z.number().nullish(),
        total_lines: z.number().nullish(),
      }),
      z.object({
        type: z.literal('text_editor_code_execution_create_result'),
        is_file_update: z.boolean(),
      }),
      z.object({
        type: z.literal('text_editor_code_execution_str_replace_result'),
        old_start: z.number().nullish(),
        old_lines: z.number().nullish(),
        new_start: z.number().nullish(),
        new_lines: z.number().nullish(),
        lines: z.array(z.string()).nullish(),
      }),
      z.object({
        type: z.literal('text_editor_code_execution_tool_result_error'),
        error_code: z.string(),
        error_message: z.string().nullish(),
      }),
    ]),
  });

  export const MCPToolUseBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('mcp_tool_use'),
    id: z.string(),
    name: z.string(),
    input: z.any(),
    server_name: z.string(),
  });

  export const MCPToolResultBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('mcp_tool_result'),
    tool_use_id: z.string(),
    content: z.union([z.string(), z.array(TextBlock_schema)]).optional(),
    is_error: z.boolean().optional(),
  });

  export const ContainerUploadBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('container_upload'),
    file_id: z.string(),
  });

  /** [Anthropic, 2025-11-24] Tool Search Tool - Result of tool search operation. */
  export const ToolSearchToolResultBlock_schema = _CommonBlock_schema.extend({
    type: z.literal('tool_search_tool_result'),
    tool_use_id: z.string(),
    content: z.union([
      // success
      z.object({
        type: z.literal('tool_search_tool_search_result'),
        tool_references: z.array(z.object({
          type: z.literal('tool_reference'),
          tool_name: z.string(),
        })),
      }),
      // error
      z.object({
        type: z.literal('tool_search_tool_result_error'),
        error_code: z.union([z.enum(['invalid_tool_input', 'unavailable', 'too_many_requests', 'execution_time_exceeded']), z.string()]),
        error_message: z.string().nullish(),
      }),
    ]),
  });


  /// Block Constructors

  export function TextBlock(text: string, debugSender: string): z.infer<typeof TextBlock_schema> {
    // HOTFIX - is we are here, issues have already happened, and we can't let this stay
    if (hotFixAntShipNoEmptyTextBlocks && !text) {
      console.log(`[Anthropic] Empty text block from: ${debugSender}. Forcing '\\n' to unbreak.`);
      text = '\n';
    }
    return { type: 'text', text };
  }

  export function ImageBlock(mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp', base64: string): z.infer<typeof ImageBlock_I_schema> {
    return { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } };
  }

  export function ToolUseBlock(id: string, name: string, input: string | null): z.infer<typeof ToolUseBlock_schema> {
    // Anthropic Tool Invocations want the input as object, and will reject 'null' inputs for instance.
    // - ".input: Input should be a valid dictionary" - Anthropic
    // - ".input: Field required" - Anthropic
    // -> we replace 'null' and '', with {}
    let inputObj: any = {}; // 2024-11-03: Anthropic requires an object in 'input'
    if (input)
      try {
        inputObj = JSON.parse(input);
      } catch {
        // malformed arguments (e.g. a call stopped mid-arguments): an unparsable history item would otherwise fail every later request
      }
    return { type: 'tool_use', id, name, input: inputObj };
  }

  export function ToolResultBlock(tool_use_id: string, content: z.infer<typeof ToolResultBlock_I_schema>['content'], is_error?: boolean): z.infer<typeof ToolResultBlock_I_schema> {
    return { type: 'tool_result', tool_use_id, content, is_error };
  }

  export function ThinkingBlock(thinking: string, signature: string): z.infer<typeof ThinkingBlock_schema> {
    return { type: 'thinking', thinking, signature };
  }

  export function RedactedThinkingBlock(data: string): z.infer<typeof RedactedThinkingBlock_schema> {
    return { type: 'redacted_thinking', data };
  }

  export function blockSetCacheControl(block: z.infer<typeof _CommonBlock_schema>, cacheControl: z.infer<typeof _CacheControl_schema>['type']): void {
    block.cache_control = { type: cacheControl };
  }

}

export namespace AnthropicWire_Messages {
  /**
   * Input content blocks are a superset of output blocks.
   * Input content blocks as of 2025-10-17:
   * - Text, Image, Document, Search result
   * - Thinking, Redacted thinking
   * - Tool use, Tool result
   * - Server tool use, Web search tool result, Web fetch tool result
   * - Code execution tool result, Bash code execution tool result, Text editor code execution tool result
   * - MCP tool use, MCP tool result
   * - Container upload
   */
  const _ContentBlockInput_schema = z.discriminatedUnion('type', [
    // Common Blocks (both input and output)
    AnthropicWire_Blocks.TextBlock_schema,
    AnthropicWire_Blocks.ThinkingBlock_schema,
    AnthropicWire_Blocks.RedactedThinkingBlock_schema,
    AnthropicWire_Blocks.ToolUseBlock_schema,
    // Input-Only Blocks
    AnthropicWire_Blocks.ImageBlock_I_schema,
    AnthropicWire_Blocks.DocumentBlock_I_schema,
    AnthropicWire_Blocks.SearchResultBlock_I_schema,
    AnthropicWire_Blocks.ToolResultBlock_I_schema,
    // Server Tool Blocks (originates from output -> copied to input)
    AnthropicWire_Blocks.ServerToolUseBlock_schema,
    AnthropicWire_Blocks.WebSearchToolResultBlock_schema,
    AnthropicWire_Blocks.WebFetchToolResultBlock_schema,
    AnthropicWire_Blocks.CodeExecutionToolResultBlock_schema,
    AnthropicWire_Blocks.BashCodeExecutionToolResultBlock_schema,
    AnthropicWire_Blocks.TextEditorCodeExecutionToolResultBlock_schema,
    AnthropicWire_Blocks.MCPToolUseBlock_schema,
    AnthropicWire_Blocks.MCPToolResultBlock_schema,
    AnthropicWire_Blocks.ContainerUploadBlock_schema,
    AnthropicWire_Blocks.ToolSearchToolResultBlock_schema,
  ]);

  export const MessageInput_schema = z.object({
    role: z.enum([
      'user', 'assistant',
      // 'system', // [2026-06-09] we don't want to support this role for now, for uniformity with other ai providers; however we may want to specialize some high-level AIX parts to these in the future
    ]),
    content: z.array(_ContentBlockInput_schema), // NOTE: could be a string (see below), but we force it to be an array
    // content: z.union([z.string(), z.array(_ContentBlockInput_schema)]),
  });

  /**
   * Output content blocks are generated by the model.
   * Output content blocks as of 2025-10-17:
   * - Text
   * - Thinking, Redacted thinking
   * - Tool use
   * - Server tool use, Web search tool result, Web fetch tool result
   * - Code execution tool result, Bash code execution tool result, Text editor code execution tool result
   * - MCP tool use, MCP tool result
   * - Container upload
   * - Tool reference
   */
  export const ContentBlockOutput_schema = z.discriminatedUnion('type', [
    // Common Blocks (both input and output)
    AnthropicWire_Blocks.TextBlock_schema,
    AnthropicWire_Blocks.ThinkingBlock_schema,
    AnthropicWire_Blocks.RedactedThinkingBlock_schema,
    AnthropicWire_Blocks.ToolUseBlock_schema,
    // Server Tool Blocks (originate here)
    AnthropicWire_Blocks.ServerToolUseBlock_schema,
    AnthropicWire_Blocks.WebSearchToolResultBlock_schema,
    AnthropicWire_Blocks.WebFetchToolResultBlock_schema,
    AnthropicWire_Blocks.CodeExecutionToolResultBlock_schema,
    AnthropicWire_Blocks.BashCodeExecutionToolResultBlock_schema,
    AnthropicWire_Blocks.TextEditorCodeExecutionToolResultBlock_schema,
    AnthropicWire_Blocks.MCPToolUseBlock_schema,
    AnthropicWire_Blocks.MCPToolResultBlock_schema,
    AnthropicWire_Blocks.ContainerUploadBlock_schema,
    AnthropicWire_Blocks.ToolSearchToolResultBlock_schema, // [Anthropic, 2025-11-24] Tool Search Tool
  ]);

  /// Forward-compatibility (2026-06-09): unknown/future output block types must not kill the stream

  /** Runtime set of the known output block types - derived from ContentBlockOutput_schema. */
  const _contentBlockOutputKnownTypes: ReadonlySet<string> = new Set<string>(
    ContentBlockOutput_schema.options.flatMap(option => [...option.shape.type.values]),
  );

  /**
   * Loose-parses output blocks with unknown types (e.g. 'fallback', 'compaction', 'advisor_tool_result', 'connector_text' - all beta-gated as of 2026-06-09).
   * Known types are excluded, so malformed known blocks still fail validation instead of degrading silently.
   * `abort` and the union's error: for a parse failure to name the broken field of a known block (see wireKnownShapeError).
   */
  const _ContentBlockOutputUnknown_schema = z.looseObject({
    type: z.string().refine(type => !_contentBlockOutputKnownTypes.has(type), { abort: true }),
  });

  /** ContentBlockOutput with a loose fallback for unknown/future block types - parsers must gate on isKnownContentBlockOutput() before processing. */
  export const ContentBlockOutputResilient_schema = z.union([ContentBlockOutput_schema, _ContentBlockOutputUnknown_schema], { error: wireKnownShapeError });

  export function isKnownContentBlockOutput(block: z.infer<typeof ContentBlockOutputResilient_schema>): block is z.infer<typeof ContentBlockOutput_schema> {
    return _contentBlockOutputKnownTypes.has(block.type);
  }
}

export namespace AnthropicWire_Skills {

  // Container parameters for request
  export const ContainerParams_schema = z.object({
    /**
     * Optional. Container ID to reuse existing container
     */
    id: z.string().nullish(),
    skills: z.array(z.object({
      skill_id: z.string(), // max 64 chars - not enforced here
      type: z.enum(['anthropic', 'custom']),
      version: z.literal('latest').or(z.string()).optional(),
    })).nullish(), // max 8 skills - we don't enforce this here
  });

  // Container information in response
  export const Container_schema = z.object({
    /** Container identifier */
    id: z.string(),
    /** ISO 8601 timestamp when the container will expire */
    expires_at: z.string(),
    /** Skills that were loaded in the container */
    skills: z.array(z.object({
      skill_id: z.string(),
      type: z.enum(['anthropic', 'custom']).or(z.string()),
      version: z.string(), // loaded version
    })).nullish(),
  });

}

export namespace AnthropicWire_Tools {

  const _ToolDefinitionBase_schema = z.object({
    /** This is how the tool will be called by the model and in tool_use blocks. */
    name: z.string(),

    /** 2024-10-22: cache-control can be set on the Tools block as well. We could make use of this instead of the System Instruction blocks for prompts with longer tools. */
    cache_control: AnthropicWire_Blocks._CacheControl_schema.nullish(),

    /** When true, tool is not loaded into context initially - discovered via tool_search when needed. */
    defer_loading: z.boolean().optional(),

    /** Specifies which contexts can invoke this tool. */
    allowed_callers: z.array(z.enum([
      'direct', // (default) direct by model
      'code_execution_20250825', 'code_execution_20260120', // allow programmatically from code execution
    ])).optional(),

    /** Structured Outputs - guarantees tool names and inputs match schema exactly. */
    strict: z.boolean().optional(),
  });

  const _CustomToolDefinition_schema = _ToolDefinitionBase_schema.extend({
    /**
     * Client defined tool (non-built-in).
     * Note: we force the value to be 'custom' although the API would allow for undefined or null as well. For ease
     *       of development, we force the value to be 'custom' to use a discriminating union.
     */
    type: z.literal('custom'),  // ..nullish() // see note above

    /**
     * Description of what this tool does. Tool descriptions should be as detailed as possible.
     * The more information that the model has about what the tool is and how to use it, the better it will perform.
     * @see aixFunctionCallSchema
     */
    description: z.string().optional(),

    /**
     * [JSON schema](https://json-schema.org/) for this tool's input.
     *
     * This defines the shape of the `input` that your tool accepts and that the model will provide.
     */
    input_schema: z.looseObject({
      type: z.literal('object'),
      properties: z.record(z.string(), z.any()).nullish(), // FC-DEF params schema - WAS: z.json().nullable(),
      required: z.array(z.string()).optional(), // 2025-02-24: seems to be removed; we may still have this, but it may also be within the 'properties' object
    }),

    /** Eager Input Streaming - tool inputs streamed earlier during generation for lower latency. */
    eager_input_streaming: z.boolean().optional(),

    /** Provide sample tool calls */
    input_examples: z.array(z.record(z.string(), z.any())).optional(),
  });


  // Latest Tool Versions (sorted alphabetically by tool name)
  // Deprecated versions (removed):
  // - bash_20241022 -> bash_20250124
  // - code_execution_20250522 (legacy, python only) -> code_execution_20250825 (bash and many programming languages)
  // - computer_20241022 -> computer_20250124
  // - text_editor_20241022, text_editor_20250124, text_editor_20250429 -> text_editor_20250728

  /** BETA (standalone): requires "computer-use-*" beta header. GA as sub-tool of code_execution. */
  const _BashTool_20250124_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('bash_20250124'),
    name: z.literal('bash'),
  });

  // -- Code Execution Tools --

  /**
   * Supports Bash commands, file operations, and multiple languages.
   * When this tool is provided, Claude automatically gains access to two sub-tools:
   * - 'bash_code_execution': Run shell commands
   * - 'text_editor_code_execution': View, create, and edit files, including writing code
   */
  const _CodeExecutionTool_20250825_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('code_execution_20250825'),
    name: z.literal('code_execution'),
  });

  /**
   * [Anthropic, Jan 2026 BETA] Code execution REPL-based code execution with persistent state across calls (daemon mode + gVisor checkpoint).
   * BETA: As of 2026-03-21, this is not the default - all models still support code_execution_20250825
   */
  const _CodeExecutionTool_20260120_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('code_execution_20260120'),
    name: z.literal('code_execution'),
  });

  // -- Computer Use Tools (BETA: requires computer-use-* beta header) --

  /** BETA: requires "computer-use-2025-01-24" beta header. */
  const _ComputerUseTool_20250124_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('computer_20250124'),
    name: z.literal('computer'),
    display_height_px: z.number(),
    display_width_px: z.number(),
    display_number: z.number().nullish(),
  });

  /** BETA: requires "computer-use-2025-11-24" beta header. Adds enable_zoom. */
  const _ComputerUseTool_20251124_schema = _ComputerUseTool_20250124_schema.extend({
    type: z.literal('computer_20251124'),
    enable_zoom: z.boolean().optional(),
  });

  const _MemoryTool_20250818_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('memory_20250818'),
    name: z.literal('memory'),
  });

  /** BETA (standalone): requires "computer-use-*" beta header. GA as sub-tool of code_execution. */
  const _TextEditor_20250728_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('text_editor_20250728'),
    name: z.literal('str_replace_based_edit_tool'),
    max_characters: z.number().nullish(),
  });

  /** [Anthropic, 2025-11-24] Tool Search Tool - constructs regex patterns (e.g., "weather", "get_.*_data") to search tool names/descriptions. */
  const _ToolSearchToolRegex_20251119_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('tool_search_tool_regex_20251119'),
    name: z.literal('tool_search_tool_regex'),
  });

  /** [Anthropic, 2025-11-24] Tool Search Tool - BM25 variant (natural language search) - uses natural language queries to search for tools. */
  const _ToolSearchToolBM25_20251119_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('tool_search_tool_bm25_20251119'),
    name: z.literal('tool_search_tool_bm25'),
  });

  // -- Web Fetch Tools --

  const _WebFetchTool_20250910_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('web_fetch_20250910'),
    name: z.literal('web_fetch'),
    allowed_domains: z.array(z.string()).nullish(),
    blocked_domains: z.array(z.string()).nullish(),
    citations: z.object({ enabled: z.boolean() }).nullish(),
    max_content_tokens: z.number().nullish(),
    max_uses: z.number().nullish(),
  });

  /** [Anthropic, Feb 2026 GA] */
  const _WebFetchTool_20260209_schema = _WebFetchTool_20250910_schema.extend({
    type: z.literal('web_fetch_20260209'),
  });

  /** [Anthropic, Mar 2026] Adds `use_cache` - only in SDK types, not yet in public docs. */
  const _WebFetchTool_20260309_schema = _WebFetchTool_20260209_schema.extend({
    type: z.literal('web_fetch_20260309'),
    use_cache: z.boolean().optional(), // default true; set false to bypass cache and fetch fresh content
  });

  /**
   * [Anthropic, 2026-06-11 GA] Latest - adds `response_inclusion`.
   * When the fetch was called programmatically from a completed code-execution call (dynamic filtering), 'excluded'
   * drops the nested server_tool_use(web_fetch) + web_fetch_tool_result pair from the response entirely (verified
   * empirically: ~98% response size reduction on a full page fetch). Default 'full' (unchanged from prior versions).
   * Direct calls, or code-execution calls that paused before completing, are always returned in full regardless.
   */
  const _WebFetchTool_20260318_schema = _WebFetchTool_20260309_schema.extend({
    type: z.literal('web_fetch_20260318'),
    response_inclusion: z.enum(['full', 'excluded']).optional(), // default: 'full'
  });

  // -- Web Search Tools --

  const _WebSearchTool_20250305_schema = _ToolDefinitionBase_schema.extend({
    type: z.literal('web_search_20250305'),
    name: z.literal('web_search'),
    allowed_domains: z.array(z.string()).nullish(),
    blocked_domains: z.array(z.string()).nullish(),
    max_uses: z.number().nullish(),
    user_location: z.any().nullish(), // UserLocation schema
  });

  /** [Anthropic, Feb 2026 GA] Web search v2. */
  const _WebSearchTool_20260209_schema = _WebSearchTool_20250305_schema.extend({
    type: z.literal('web_search_20260209'),
  });

  /** [Anthropic, 2026-06-11 GA] Latest - adds `response_inclusion`, see _WebFetchTool_20260318_schema for semantics. */
  const _WebSearchTool_20260318_schema = _WebSearchTool_20260209_schema.extend({
    type: z.literal('web_search_20260318'),
    response_inclusion: z.enum(['full', 'excluded']).optional(), // default: 'full'
  });


  export const ToolDefinition_schema = z.discriminatedUnion('type', [
    // Client-side tools
    _CustomToolDefinition_schema,
    // Hosted tool definitions & Hosted Tools
    _BashTool_20250124_schema,
    _CodeExecutionTool_20250825_schema,
    _CodeExecutionTool_20260120_schema,
    _ComputerUseTool_20250124_schema, // BETA
    _ComputerUseTool_20251124_schema, // BETA
    _MemoryTool_20250818_schema,
    _TextEditor_20250728_schema,
    _ToolSearchToolBM25_20251119_schema, // [Anthropic, 2025-11-24] Tool Search Tool - BM25 variant
    _ToolSearchToolRegex_20251119_schema, // [Anthropic, 2025-11-24] Tool Search Tool - Regex variant
    _WebFetchTool_20250910_schema,
    _WebFetchTool_20260209_schema,
    _WebFetchTool_20260309_schema,
    _WebFetchTool_20260318_schema,
    _WebSearchTool_20250305_schema,
    _WebSearchTool_20260209_schema,
    _WebSearchTool_20260318_schema,
  ]);

}


//
// Messages > Create
//
export namespace AnthropicWire_API_Message_Create {

  /// Shared Schemas

  /**
   * Stop reason values that indicate why Claude stopped generating.
   * - 'end_turn': the model reached a natural stopping point
   * - 'max_tokens': exceeded the requested max_tokens limit
   * - 'stop_sequence': one of the custom stop_sequences was generated
   * - 'tool_use': the model wants to use a tool
   * - 'pause_turn': paused for server tools (e.g. web search)
   * - 'refusal': Claude refused due to safety concerns
   * - 'model_context_window_exceeded': hit the model's context window limit
   *
   * Tolerant parsing: unknown values (e.g. 'compaction' from the compact-2026-01-12 beta) must
   * not kill the stream - the parser routes them through aixResilientUnknownValue.
   */
  const StopReason_schema = z.enum([
    'end_turn',
    'max_tokens',
    'stop_sequence',
    'tool_use',
    'pause_turn',
    'refusal',
    'model_context_window_exceeded',
  ]).or(z.string());

  /**
   * Structured stop details, paired with stop_reason. Currently only populated when stop_reason === 'refusal'.
   * Both `type` and `category` are loosely typed for forward-compat - parser warns on unknown `type`.
   */
  const StopDetails_schema = z.object({
    type: z.enum(['refusal']).or(z.string()),
    // [2026-09-21] Docs now list 'general_harms' where 'military_weapons' stood on 2026-06-30 - renamed/replaced upstream, not additive.
    // No functional impact (the `.or(z.string())` fallback already covers any category verbatim), comment-only sync.
    category: z.enum(['cyber', 'bio', 'reasoning_extraction', 'frontier_llm', 'general_harms']).or(z.string()).nullish(),
    explanation: z.string().nullish(),
    /** [Anthropic, 2026-06-09] Model suggested for a direct retry when a server-side fallback could not run (e.g. fallback model rate-limited). Hint only, may be null. */
    recommended_model: z.string().nullish(),
  });

  /// Request

  export type Request = z.infer<typeof Request_schema>;
  /**
   * [Anthropic, 2026-09-01] Preserved-thinking controls (beta `thinking-binding-controls-2026-08-01`): what to do with a replayed
   * thinking block whose conversation prefix changed (Fable 5.1+) - 'error' (default) 400s, 'drop_block' drops it and every later
   * thinking block, reported in the response `input_transformations`. Requires the header; Bedrock rejects the field.
   */
  const ThinkingBlockBinding_schema = z.object({
    prefix_mismatch_behavior: z.enum(['error', 'drop_block']),
  });

  export const Request_schema = z.object({
    /**
     * (required) The maximum number of tokens to generate before stopping.
     */
    max_tokens: z.number(),

    /**
     * (required) The model to use for generating the response.
     * See [models](https://docs.anthropic.com/en/docs/models-overview) for additional details and options.
     */
    model: z.string(),

    /**
     * Container configuration for code execution tools.
     * Can be a container ID string to reuse, or a ContainerParams object to configure.
     */
    container: z.union([
      z.string(),
      AnthropicWire_Skills.ContainerParams_schema,
    ]).nullish(),

    /**
     * Context management configuration.
     * Controls how Claude manages context across requests (e.g., clearing tool results).
     */
    context_management: z.object({
      edits: z.array(z.any()).optional(), // ClearToolUses20250919 and future edit types
    }).nullish(),

    mcp_servers: z.array(z.object({
      type: z.literal('url'),
      url: z.string(),
      name: z.string(),
      authorization_token: z.string().nullish(),
      tool_configuration: z.any().nullish(),
    })).optional(),

    service_tier: z.enum(['auto', 'standard_only']).optional(),

    /**
     * If you want to include a system prompt, you can use the top-level system parameter - there is no "system" role for input messages in the Messages API.
     */
    system: z.array(AnthropicWire_Blocks.TextBlock_schema).optional(), // NOTE: we force ourselves to always write the array representation
    // system: z.union([z.string(), z.array(AnthropicWire_Blocks.TextBlock_schema)]).optional(),

    /**
     * (required) Input messages. - operates on alternating user and assistant conversational turns - the first message must always use the user role
     * If the final message uses the assistant role, the response content will continue immediately from the content in that message.
     * This can be used to constrain part of the model's response.
     */
    messages: z.array(AnthropicWire_Messages.MessageInput_schema),
    // 2024-10-22: Removed the refine() method, as this is not a requirement anymore for the API, since October 8th, 2024
    // .refine(
    //   (messages) => {
    //
    //     // Ensure the first message uses the user role
    //     if (messages.length === 0 || messages[0].role !== 'user')
    //       return false;
    //
    //     // Ensure messages alternate between user and assistant roles
    //     for (let i = 1; i < messages.length; i++)
    //       if (messages[i].role === messages[i - 1].role)
    //         return false;
    //
    //     return true;
    //   },
    //   { message: `messages must alternate between User and Assistant roles, starting with the User role` },
    // ),

    /**
     * How the model should use the provided tools. The model can use a specific tool, any available tool, or decide by itself.
     */
    tool_choice: z.union([
      z.object({ type: z.literal('auto'), disable_parallel_tool_use: z.boolean().optional() }),
      z.object({ type: z.literal('any'), disable_parallel_tool_use: z.boolean().optional() }),
      z.object({ type: z.literal('tool'), name: z.string(), disable_parallel_tool_use: z.boolean().optional() }),
      z.object({ type: z.literal('none') }),
    ]).optional(),

    /**
     * (optional) Tools that the model can use to generate the response.
     */
    tools: z.array(AnthropicWire_Tools.ToolDefinition_schema).optional(),

    /**
     * [Anthropic, Feb 2026] Top-level cache control for automatic caching.
     * When set, automatically caches the last cacheable block in the request.
     */
    cache_control: AnthropicWire_Blocks._CacheControl_schema.optional(),

    /**
     * (optional) Metadata to include with the request.
     * user_id: This should be a uuid, hash value, or other opaque identifier.
     */
    metadata: z.object({
      user_id: z.string().nullish(),
    }).optional(),

    /**
     * Custom text sequences that will cause the model to stop generating.
     */
    stop_sequences: z.array(z.string()).optional(),

    /**
     * Whether to incrementally stream the response using server-sent events. Default: false
     */
    stream: z.boolean().optional(),

    /**
     * When enabled, responses include thinking content blocks showing Claude's thinking process before the final answer.
     *
     * - display: 'omitted': empty thinking field, preserves signature for multi-turn, faster streaming
     * - block_binding: [2026-09-01] preserved-thinking controls, see ThinkingBlockBinding_schema
     */
    thinking: z.union([
      // [Anthropic, 4.6+] Adaptive thinking - Claude decides when and how much to think
      z.object({
        type: z.literal('adaptive'),
        // 'updates' (beta thinking-display-updates-2026-08-18): progress lines between tool calls only - 400 without the header
        display: z.enum(['summarized' /* default */, 'omitted', 'updates']).optional(),
        block_binding: ThinkingBlockBinding_schema.optional(),
      }),
      // Requires a minimum budget of 1,024 tokens and counts towards your max_tokens limit.
      z.object({
        type: z.literal('enabled'),
        budget_tokens: z.number(),
        display: z.enum(['summarized' /* default */, 'omitted']).optional(),
        block_binding: ThinkingBlockBinding_schema.optional(),
      }),
      // having this for completeness, but seems like it's not needed / can be omitted
      z.object({ type: z.literal('disabled') }),
      // [Anthropic, 2026-09-28] Sonnet 5.5's lowest setting ('disabled' 400s): no up-front thinking, progress updates between
      // tool calls still come back as thinking blocks with text. Effort <= 'high' only; no other field ('display'/'block_binding' 400)
      z.object({ type: z.literal('between_tools') }),
    ]).optional(),

    /**
     * Output configuration for effort-based token control and structured outputs.
     * - effort: [Anthropic, effort-2025-11-24] Allows trading off response thoroughness for efficiency.
     * - format: [Anthropic, 2026-01-29 GA] JSON schema constraint on output. Replaces deprecated top-level `output_format`.
     */
    output_config: z.object({
      effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(), // 'xhigh' added for Opus 4.7 (2026-04-16)
      format: z.object({
        type: z.literal('json_schema'),
        schema: z.any(), // JSON Schema object - validated by Anthropic
      }).optional(),
    }).optional(),

    /**
     * Defaults to 1.0. Ranges from 0.0 to 1.0. Use temperature closer to 0.0 for analytical / multiple choice, and closer to 1.0 for creative and generative tasks.
     */
    temperature: z.number().optional(),

    /**
     * Only sample from the top K options for each subsequent token.
     * Recommended for advanced use cases only. You usually only need to use `temperature`.
     */
    top_k: z.number().optional(),

    /**
     * Use nucleus sampling.
     * Recommended for advanced use cases only. You usually only need to use `temperature`.
     * */
    top_p: z.number().optional(),

    /**
     * [Anthropic, fast-mode-2026-02-01] Accelerated inference mode (up to 2.5x OTPS at 2x price). Available on Claude Fable 5.2 and Opus 5.5;
     * research preview (beta header, waitlist) on Opus 5. 400 on Opus 5.6, 4.8 and 4.7; Opus 4.6 silently runs standard, see `usage.speed`.
     * Not available on Fable 5.1 / 5, Sonnet, Batch API, Priority Tier, or partner clouds, except Fable 5.2 and Opus 5.5 on Google Cloud
     * and Microsoft Foundry, and Opus 5.6 on Google Cloud.
     * Note: switching speeds invalidates the prompt cache - requests at different speeds do not share cached prefixes.
     */
    speed: z.enum(['fast']).optional(),

    /**
     * [Anthropic, 2026-02-01] Geographic region for model inference.
     * - "global": default, inference may run in any available geography
     * - "us": US-only inference at 1.1x pricing
     * Only supported on Claude Opus 4.6 and subsequent models; older models return 400.
     */
    inference_geo: z.enum(['global', 'us']).or(z.string()).nullish(),
  });

  /// Response

  export type Response = z.infer<typeof Response_schema>;
  export const Response_schema = z.object({
    // Unique object identifier.
    id: z.string(),

    // For Messages, this is always "message".
    type: z.literal('message'),
    // Conversational role of the generated message. This will always be "assistant".
    role: z.literal('assistant'),
    // The model that handled the request.
    model: z.string(),

    /**
     * OUTPUT Content generated by the model.
     * This is an array of content blocks, each of which has a type that determines its shape.
     * Resilient: unknown/future block types parse loosely - parsers gate on isKnownContentBlockOutput().
     */
    content: z.array(AnthropicWire_Messages.ContentBlockOutputResilient_schema),

    /**
     * The reason why Claude stopped generating.
     * In non-streaming mode this value is always non-null. In streaming mode, it is null in the message_start event and non-null otherwise.
     */
    stop_reason: StopReason_schema
      .nullish(), // [Anthropic-compatible gateways, 2026-10] omitted at message_start, not null
    // Which custom stop sequence was generated, if any.
    stop_sequence: z.string()
      .nullish(), // [Anthropic-compatible gateways, 2026-10] omitted, not null

    /**
     * Structured stop details. Present when stop_reason === 'refusal' (carries category + explanation).
     * In streaming, stop_details is null at message_start and appears on message_delta alongside stop_reason.
     */
    stop_details: StopDetails_schema.nullish(),

    /**
     * [Anthropic, 2026-09-01] Thinking blocks dropped from the request, only with the `thinking-binding-controls-2026-08-01` header.
     * reason: 'model_binding_mismatch' (an older model can't read a newer block) | 'prefix_binding_mismatch' (history edited, with
     * block_binding 'drop_block') | 'organization_binding_mismatch' (a block from another organization: Anthropic org, AWS account
     * or GCP project). Streaming: on the message_start message. Loosely typed for forward-compat.
     */
    input_transformations: z.array(z.object({
      type: z.string(), // 'thinking_dropped'
      path: z.string(), // 'messages.1.content.0'
      reason: z.string(),
    })).nullish(),

    /**
     * Billing and rate-limit usage.
     * Token counts represent the underlying cost to Anthropic's systems.
     */
    usage: z.object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      // [Anthropic, 2026-05-28] reasoning token breakdown - thinking_tokens is a subset of output_tokens (already counted in it)
      output_tokens_details: z.object({
        thinking_tokens: z.number(),
      }).nullish(),
      cache_creation_input_tokens: z.number().nullish(),
      cache_read_input_tokens: z.number().nullish(),
      cache_creation: z.object({
        ephemeral_1h_input_tokens: z.number(),
        ephemeral_5m_input_tokens: z.number(),
      }).nullish(),
      server_tool_use: z.object({
        web_fetch_requests: z.number(),
        web_search_requests: z.number(),
        tool_search_requests: z.number().optional(), // [Anthropic, 2025-11-24] Tool Search Tool usage
      }).nullish(),
      service_tier: z.enum(['standard', 'priority', 'batch']).or(z.string()).nullish(), // .or(string): a tier added by the vendor must not fail the event
      // [Anthropic, fast-mode-2026-02-01] actual speed used - on every first-party response, 'standard' when the request had no `speed`
      // (Opus 4.6 reports 'standard' on its silent fast->standard fallback); absent on Bedrock, which never takes `speed`
      speed: z.enum(['fast', 'standard']).or(z.string()).nullish(),
      inference_geo: z.string().nullish(),
    }),

    /**
     * Context management response.
     * Information about context management strategies applied during the request.
     */
    context_management: z.object({
      applied_edits: z.array(z.object({
        type: z.string(), // e.g., 'clear_tool_uses_20250919'
        cleared_tool_uses: z.number().optional(),
        cleared_input_tokens: z.number().optional(),
      })).optional(),
    }).nullish(),

    /**
     * Container information.
     * Non-null if a container tool (e.g., code execution) was used.
     */
    container: AnthropicWire_Skills.Container_schema.nullish(),
  });

  /// Streaming Response

  export const event_MessageStart_schema = z.object({
    type: z.literal('message_start'),
    message: Response_schema,
  });

  export const event_MessageStop_schema = z.object({
    type: z.literal('message_stop'),
  });

  export const event_MessageDelta_schema = z.object({
    type: z.literal('message_delta'),
    // MessageDelta
    delta: z.object({
      stop_reason: StopReason_schema.nullable(),
      stop_sequence: z.string()
        .nullish(), // [Anthropic-compatible gateways, 2026-10] omitted, not null
      /**
       * Structured stop details - present alongside stop_reason === 'refusal' (category + explanation).
       */
      stop_details: StopDetails_schema.nullish(),
      /**
       * Container state updates - present when Skills/code_execution tools are used.
       * Provides container id/expiry that may differ from message_start if the container was created mid-stream.
       */
      container: AnthropicWire_Skills.Container_schema.nullish(),
    }),
    // MessageDeltaUsage - extended to include cache and server tool metrics
    usage: z.object({
      cache_creation_input_tokens: z.number().nullish(),
      cache_read_input_tokens: z.number().nullish(),
      input_tokens: z.number().nullish(),
      output_tokens: z.number(),
      // [Anthropic, 2026-05-28] reasoning token breakdown - cumulative thinking_tokens (subset of output_tokens)
      output_tokens_details: z.object({
        thinking_tokens: z.number(),
      }).nullish(),
      server_tool_use: z.object({
        web_fetch_requests: z.number().optional(),
        web_search_requests: z.number().optional(),
        tool_search_requests: z.number().optional(),
      }).nullish(),
    }),
  });

  export const event_ContentBlockStart_schema = z.object({
    type: z.literal('content_block_start'),
    index: z.number(),
    content_block: AnthropicWire_Messages.ContentBlockOutputResilient_schema,
  });

  export const event_ContentBlockStop_schema = z.object({
    type: z.literal('content_block_stop'),
    index: z.number(),
  });

  const _ContentBlockDeltaKnown_schema = z.union([
    z.object({
      type: z.literal('text_delta'),
      text: z.string(),
    }),
    z.object({
      type: z.literal('input_json_delta'),
      partial_json: z.string(),
    }),
    z.object({
      type: z.literal('thinking_delta'),
      thinking: z.string(),
    }),
    z.object({
      type: z.literal('signature_delta'),
      signature: z.string(),
    }),
    z.object({
      // created by the hosted web_search tool, at least, in which case the citation is: Extract<typeof _TextBlockCitations_schema, { type: 'web_search_result_location' }>
      type: z.literal('citations_delta'),
      citation: z.unknown(), // kept as sent: see TextBlock_schema.citations
    }),
  ]);

  /** Runtime set of the known delta types - derived from _ContentBlockDeltaKnown_schema. */
  const _contentBlockDeltaKnownTypes: ReadonlySet<string> = new Set<string>(
    _ContentBlockDeltaKnown_schema.options.flatMap(option => [...option.shape.type.values]),
  );

  /**
   * Forward-compatibility (2026-06-09): unknown delta types (e.g. 'compaction_delta' from the compact beta)
   * parse loosely instead of failing the stream. Known types are excluded, so malformed known deltas still fail validation,
   * and `abort` with the union's error makes that failure name the broken field (see wireKnownShapeError).
   */
  const _ContentBlockDeltaUnknown_schema = z.looseObject({
    type: z.string().refine(type => !_contentBlockDeltaKnownTypes.has(type), { abort: true }),
  });

  export const event_ContentBlockDelta_schema = z.object({
    type: z.literal('content_block_delta'),
    index: z.number(),
    delta: z.union([_ContentBlockDeltaKnown_schema, _ContentBlockDeltaUnknown_schema], { error: wireKnownShapeError }),
  });

  export function isKnownContentBlockDelta(delta: z.infer<typeof event_ContentBlockDelta_schema>['delta']): delta is z.infer<typeof _ContentBlockDeltaKnown_schema> {
    return _contentBlockDeltaKnownTypes.has(delta.type);
  }

}
