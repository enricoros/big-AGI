import * as z from 'zod/v4';

import { wireKnownShapeError } from './wiretypes.resilience';


//
// Implementation notes (see https://platform.openai.com/docs/changelog for upstream changes):
// - 2024-12-17: "Reasoning Effort" - added reasoning_effort and the 'developer' message role
// - 2024-11-05: "Predicted Outputs"
// - 2024-10-17: "gpt-4o-audio-preview" - not fully added: "Audio inputs and outputs are now available in the Chat Completions API" - TBA
// - 2024-10-01: "DevDay" - added prompt_tokens_details, audio_tokens, and refusal messages
// - 2024-09-12: "o1" - max_tokens is deprecated in favor of max_completion_tokens, added completion_tokens_details
// - 2024-08-06: "Structured Outputs" - added JSON Schema and strict schema adherence
// - 2024-07-09: skipping Functions as they're deprecated
// - 2024-07-09: ignoring logprobs
// - 2024-07-09: ignoring the advanced model configuration
//


/**
 * Processing tier - request and response, Chat Completions and Responses (xAI echoes it too).
 * Request: 'flex' (0.5x, slower), 'fast' (2x, up to 2.5x faster; 'priority' is the legacy name, still accepted), 'default', 'auto',
 * 'ultrafast' (6x, up to 6x faster; 2026-09-29: Responses only, per model - 400 "Invalid service_tier argument" elsewhere).
 * Response: the tier actually served - 'default' on a downgraded fast/flex request, 'priority' for fast, 'ultrafast' as is.
 * Open to new tiers rather than failing on an unknown value.
 */
const OpenAIWire_ServiceTier_schema = z.enum(['auto', 'default', 'flex', 'fast', 'priority', 'ultrafast']).or(z.string());


export namespace OpenAIWire_ContentParts {

  /// Content parts - Input

  export type TextContentPart = z.infer<typeof TextContentPart_schema>;
  export const TextContentPart_schema = z.object({
    type: z.literal('text'),
    text: z.string(),
    // [OpenRouter, 2026-07-10] Anthropic-style prompt-caching breakpoint, translated by OR for
    // paid-cache-write providers (Anthropic, Qwen). Text blocks only. Request-side, OR dialect only.
    cache_control: z.object({ type: z.literal('ephemeral') }).optional(),
  });

  const ImageContentPart_schema = z.object({
    type: z.literal('image_url'),
    image_url: z.object({
      // Either a URL of the image or the base64 encoded image data.
      url: z.string(),
      // Control how the model processes the image and generates its textual understanding.
      // https://platform.openai.com/docs/guides/vision/low-or-high-fidelity-image-understanding
      detail: z.enum(['auto', 'low', 'high']).optional(),
    }),
  });

  const OpenAI_AudioContentPart_schema = z.object({
    // [OpenAI, 2024-10-17] input content: audio
    type: z.literal('input_audio'),
    input_audio: z.object({
      // Base64 encoded audio data.
      data: z.string(),
      // The format of the encoded audio data. Currently supports "wav" and "mp3".
      format: z.enum(['wav', 'mp3']),
    }),
  });

  const OpenRouter_VideoUrlContentPart_schema = z.object({
    // [OpenRouter] input content: video by URL - OR extension, not standard OpenAI. Provider-dependent:
    // YouTube URLs pass through only to AI-Studio-served Gemini; other providers need direct/base64 URLs
    type: z.literal('video_url'),
    video_url: z.object({
      url: z.string(),
    }),
  });

  export const ContentPart_schema = z.discriminatedUnion('type', [
    TextContentPart_schema,
    ImageContentPart_schema,
    OpenAI_AudioContentPart_schema,
    OpenRouter_VideoUrlContentPart_schema,
  ]);

  export function TextContentPart(text: string): z.infer<typeof TextContentPart_schema> {
    return { type: 'text', text };
  }

  export function ImageContentPart(url: string, detail?: 'auto' | 'low' | 'high'): z.infer<typeof ImageContentPart_schema> {
    return { type: 'image_url', image_url: { url, ...(detail && { detail }) } };
  }

  export function OpenAI_AudioContentPart(data: string, format: 'wav' | 'mp3'): z.infer<typeof OpenAI_AudioContentPart_schema> {
    return { type: 'input_audio', input_audio: { data, format } };
  }

  export function OpenRouter_VideoUrlContentPart(url: string): z.infer<typeof OpenRouter_VideoUrlContentPart_schema> {
    return { type: 'video_url', video_url: { url } };
  }

  /// Content parts - Output

  const PredictedFunctionCall_schema = z.object({
    /*
     * .optional: for Mistral non-streaming generation - this is fairly weak, and does not let the discriminator work;
     *            please remove this hack asap.
     */
    type: z.enum([
      'function',
      'builtin_function', // [Moonshot, 2025-11-09] (NS-parse) Support Moonshot-over-OpenAI builtin tools (builtin_function)
    ]).optional(),
    id: z.string(),
    function: z.object({
      name: z.string(),
      /**
       * Note that the model does not always generate valid JSON, and may hallucinate parameters
       * not defined by your function schema.
       * Validate the arguments in your code before calling your function.
       */
      arguments: z.string(), // FC args STRING
    }),
  });

  export function PredictedFunctionCall(toolCallId: string, functionName: string, functionArgs: string): z.infer<typeof PredictedFunctionCall_schema> {
    return { type: 'function', id: toolCallId, function: { name: functionName, arguments: functionArgs } };
  }

  export const ToolCall_schema = z.discriminatedUnion('type', [
    PredictedFunctionCall_schema,
  ]);

  /// Annotation - Output - maybe not even content parts

  export const OpenAI_AnnotationObject_schema = z.object({
    type: z.literal('url_citation'),
    url_citation: z.object({
      start_index: z.number().optional(),
      end_index: z.number().optional(),
      title: z.string().nullish(), // absent on some hosts: the parser falls back to the url
      url: z.string(),
    }),
  });

  /** In a response: an annotation that is not this one (file_citation, ..) is null, to be ignored, where it would fail the whole reply */
  export const OpenAI_AnnotationObjectOrNull_schema = OpenAI_AnnotationObject_schema.nullable().catch((ctx) => {
    console.log('[DEV] AIX: OpenAI: unknown annotation, ignoring:', (ctx.value as any)?.type);
    return null;
  });

  // [OpenRouter, 2025-01-20] Reasoning details - structured reasoning output
  // https://openrouter.ai/docs/guides/best-practices/reasoning-tokens#reasoning-detail-types
  export const OpenRouter_ReasoningDetail_schema = z.object({
    type: z.union([
      z.enum(['reasoning.summary', 'reasoning.text', 'reasoning.encrypted']),
      z.string(),
    ]),
    text: z.string().nullish(), // Actual reasoning text (for 'text' type)
    summary: z.string().nullish(), // Summary of reasoning (for 'summary' type)
    // we don't use these for now:
    // signature: z.string().nullable().optional(), // Signature verification (for 'text' type)
    // // 'encrypted' type has 'data' field - indicates reasoning happened but not returned
    // data: z.string().optional(), // Encrypted reasoning data (for 'encrypted' type)
    // // Common metadata fields
    // id: z.string().nullable().optional(), // Unique identifier for the reasoning detail
    // format: z.union([
    //   z.enum(['unknown', 'openai-responses-v1', 'xai-responses-v1', 'anthropic-claude-v1']),
    //   z.string(),
    // ]).optional(), // Format of the reasoning detail
    // index: z.number().optional(), // Sequential index of the reasoning detail
  });

}

export namespace OpenAIWire_Messages {

  /// Messages - Input

  // const _optionalParticipantName = z.string().optional();

  const SystemMessage_schema = z.object({
    role: z.literal('system'),
    // array form: only used to carry a trailing cache_control breakpoint (OpenRouter dialect)
    content: z.union([z.string(), z.array(OpenAIWire_ContentParts.TextContentPart_schema)]),
    // name: _optionalParticipantName,
  });

  const OpenAI_DeveloperMessage_schema = z.object({
    // [OpenAI, 2024-12-17] The developer message
    role: z.literal('developer'),
    content: z.string(), // Note: content could be an unspecified 'array' according to the docs, but we constrain it to string here
    // name: _optionalParticipantName,
  });

  const UserMessage_schema = z.object({
    role: z.literal('user'),
    content: z.union([z.string(), z.array(OpenAIWire_ContentParts.ContentPart_schema)]),
    // name: _optionalParticipantName,
  });

  export const AssistantMessage_schema = z.object({
    role: z.literal('assistant'),
    /**
     * The contents of the assistant message. Required unless tool_calls or function_call is specified.
     *
     * NOTE: the spec allows an array of content parts here ("one or more of type text, or exactly one of
     *       type refusal") - we only use the array form to carry a trailing cache_control breakpoint
     *       (OpenRouter dialect); the response-side ChoiceMessage_NS_schema overrides this field.
     */
    content: z.union([z.string(), z.array(OpenAIWire_ContentParts.TextContentPart_schema)]).nullable(),
    /**
     * The tool calls generated by the model, such as function calls.
     */
    tool_calls: z.array(OpenAIWire_ContentParts.ToolCall_schema).optional()
      .nullable(), // [Mistral] added .nullable()
    /**
     * [OpenAI, 2024-10-01] The refusal message generated by the model.
     */
    refusal: z.string().nullable().optional(),
    /**
     * [OpenAI, 2024-10-17] Data about a previous audio response from the model. Usage depends on the context:
     * - request (this schema): has an id, if present
     * - non-streaming response: has the generated audio and some metadata
     * - streaming response: NO audio fields
     */
    audio: z.object({
      id: z.string(),
    }).nullable().optional(),

    /** [OpenRouter, 2025-01-20] Reasoning traces with multiple blocks (summary, text, encrypted). */
    reasoning_details: z.array(OpenAIWire_ContentParts.OpenRouter_ReasoningDetail_schema).optional(),

    /**
     * [DeepSeek, 2026-04-24] Chain-of-thought reasoning text.
     * - Response: emitted by V4 thinking-by-default; parsed into a 'ma' reasoning part.
     * - (this) Request: MUST be echoed back on assistant turns that carry tool_calls (otherwise HTTP 400: "The reasoning_content in the thinking mode must be passed back to the API.").
     */
    reasoning_content: z.string().nullable().optional(),

    // function_call: // ignored, as it's deprecated
    // name: _optionalParticipantName, // omitted by choice: generally unsupported
  });

  const ToolMessage_schema = z.object({
    role: z.literal('tool'),
    content: z.string(), // FC-R response STRING
    tool_call_id: z.string(),
  });

  export function ToolMessage(toolCallId: string, content: string): z.infer<typeof ToolMessage_schema> {
    return { role: 'tool', content, tool_call_id: toolCallId };
  }

  export const Message_schema = z.discriminatedUnion('role', [
    SystemMessage_schema,
    OpenAI_DeveloperMessage_schema,
    UserMessage_schema,
    AssistantMessage_schema,
    ToolMessage_schema,
  ]);

}

export namespace OpenAIWire_Tools {

  /// Tool definitions - Input

  export type FunctionDefinition = z.infer<typeof FunctionDefinition_schema>;
  export const FunctionDefinition_schema = z.object({
    /**
     * The name of the function to be called. Must be a-z, A-Z, 0-9, or contain underscores and dashes, with a maximum length of 64.
     */
    name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, {
      message: 'Tool name must be 1-64 characters long and contain only letters, numbers, underscores, and hyphens',
    }),
    /**
     * A description of what the function does, used by the model to choose when and how to call the function.
     */
    description: z.string().optional(),
    /**
     * The parameters the functions accepts, described as a JSON Schema object.
     * Omitting parameters defines a function with an empty parameter list.
     */
    parameters: z.object({
      type: z.literal('object'),
      /**
       * For stricter validation, use the OpenAPI_Schema.Object_schema
       */
      properties: z.json().optional(), // FC-DEF params schema
      required: z.array(z.string()).optional(),
      additionalProperties: z.boolean().optional(), // set to false by the adapter for strict tool invocations: undeclared here, the request parse stripped it
    }).optional(),
    /**
     * [OpenAI Structured Outputs, 2024-08-06]
     * Whether to enable strict schema adherence when generating the function call. Defaults to false.
     * [OpenAI] Only a subset of the schema would be supported and enforced.
     */
    strict: z.boolean().optional(),
  });

  export const ToolDefinition_schema = z.discriminatedUnion('type', [
    z.object({
      type: z.literal('function'),
      function: FunctionDefinition_schema,
    }),
    // [Moonshot, 2025-11-09] (definition) Support Moonshot-over-OpenAI - builtin_function for Kimi's $web_search
    z.object({
      type: z.literal('builtin_function'),
      function: z.object({
        name: z.string(), // Allows names like $web_search
        description: z.string().optional(),
      }),
    }),
    // [OpenRouter, 2026-09-08] server tools, run by OpenRouter itself (behavior: aix.wiretypes.openrouter.ts). Parameter
    // names are OpenRouter's: https://openrouter.ai/docs/guides/features/server-tools/web-search and /web-fetch
    z.object({
      type: z.literal('openrouter:web_search'),
      parameters: z.object({
        engine: z.enum(['auto', 'native', 'exa', 'parallel', 'firecrawl', 'perplexity']).optional(), // default 'auto': native where the provider has it, else Exa
        mode: z.string().optional(), // Exa: instant|fast|auto|deep-lite|deep|deep-reasoning, Parallel: turbo|fast|basic|advanced; not validated against the engine upstream
        max_results: z.number().int().min(1).max(25).optional(), // Perplexity: 1-20; ignored by native
        max_uses: z.number().int().min(1).optional(), // enforced one above the number set (aix.wiretypes.openrouter.ts)
        max_total_results: z.number().int().min(1).optional(),
        search_context_size: z.enum(['low', 'medium', 'high']).optional(), // ignored by native and Firecrawl
        max_characters: z.number().int().min(1).max(100000).optional(), // wins over search_context_size; ignored by native and Firecrawl
      }).optional(),
    }),
    z.object({
      type: z.literal('openrouter:web_fetch'),
      parameters: z.object({
        engine: z.enum(['auto', 'native', 'exa', 'openrouter', 'firecrawl', 'parallel']).optional(),
        max_uses: z.number().int().min(1).optional(), // enforced one above the number set (aix.wiretypes.openrouter.ts)
        max_content_tokens: z.number().int().min(1).optional(),
      }).optional(),
    }),
  ]);

  export const ToolChoice_schema = z.union([
    z.literal('none'), // Do not use any tools
    z.literal('auto'), // Let the model decide whether to use tools or generate content
    z.literal('required'), // Must call one or more
    z.object({
      type: z.literal('function'),
      function: z.object({ name: z.string() }),
    }),
    // [Mistral] Mistral only, requires an 'any' value
    // Commented because we'll disable Mistral function calling instead
    // z.literal('any'),
  ]);

}


//
// Chat > Create chat completion
//
export namespace OpenAIWire_API_Chat_Completions {

  /// Request

  export type Request = z.infer<typeof Request_schema>;
  export const Request_schema = z.object({

    // basic input
    model: z.string(),
    messages: z.array(OpenAIWire_Messages.Message_schema),

    // tool definitions and calling policy
    tools: z.array(OpenAIWire_Tools.ToolDefinition_schema).optional(),
    tool_choice: OpenAIWire_Tools.ToolChoice_schema.optional(),
    parallel_tool_calls: z.boolean().optional(), // defaults to true

    // common model configuration
    max_completion_tokens: z.number().int().positive().optional(),
    max_tokens: z.number().optional(), // DEPRECATED
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),

    // new output modalities
    modalities: z.array(z.enum([
      'text', 'audio',
      'image', // [OpenRouter, 2025-12-31] Extension for requesting Image output
    ])).optional(), // defaults to ['text']
    audio: z.object({  // Parameters for audio output. Required when audio output is requested with `modalities: ["audio"]`
      voice: z.enum([
        'ash', 'ballad', 'coral', 'sage', 'verse', // recommended
        'alloy', 'echo', 'shimmer', // discouraged
        'marin', // new
      ]),
      format: z.enum(['wav', 'mp3', 'flac', 'opus', 'pcm16']),
    }).optional(),

    // [OpenRouter, 2025-12-31] Extension for Image Generation Configuration (works with Gemini models at the beginning)
    image_config: z.object({
      aspect_ratio: z.enum(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1']).optional(),
      image_size: z.enum(['1K', '2K', '4K']).optional(),
    }).optional(),

    // API configuration
    n: z.number().int().positive().optional(), // Defaults to 1, as the derived-ecosystem does not support it
    stream: z.boolean().optional(), // If set, partial message deltas will be sent, with the stream terminated by a `data: [DONE]` message.
    stream_options: z.object({
      include_usage: z.boolean().optional(), // If set, an additional chunk will be streamed with a 'usage' field on the entire request.
    }).optional(),
    reasoning_effort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(), // [OpenAI, 2024-12-17] [Perplexity, 2025-06-23] reasoning effort; [DeepSeek, 2026-04-23] 'max' added for V4
    // OpenAI and [OpenRouter, 2025-01-20] Verbosity parameter - maps to output_config.effort for Anthropic models
    // https://openrouter.ai/docs/api/reference/parameters#verbosity
    verbosity: z.enum([
      'low', 'medium', 'high',
      'xhigh', // [OpenRouter, 2026-04-16] Anthropic Opus 4.7+ via verbosity
      'max', // [OpenRouter, 2026-02-06] Anthropic Opus 4.6+ via verbosity
    ]).optional(),
    // [OpenRouter, 2025-11-11] Unified reasoning parameter for all models
    reasoning: z.object({
      max_tokens: z.int().optional(), // Token-based control (Anthropic, Gemini): 1024-32000
      effort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(), // Effort-based control (OpenAI o1/o3/GPT-5, xAI, DeepSeek): allocates % of max_tokens
      mode: z.enum(['standard', 'pro']).optional(), // [OpenRouter, 2026-07-11] GPT-5.6+: 'pro' on a base id reroutes to the matching '*-pro' model
      enabled: z.boolean().optional(), // Simple enable with medium effort defaults
      exclude: z.boolean().optional(), // Use reasoning internally without returning it in response
    }).optional(),
    prediction: z.object({ // [OpenAI, 2024-11-05] Predicted Outputs - for regenerating a file with only minor changes to most of the content.
      type: z.literal('content'),
      content: z.union([z.string(), z.array(OpenAIWire_ContentParts.ContentPart_schema)]),
    }).optional(),
    response_format: z.discriminatedUnion('type', [
      z.object({
        type: z.literal('text'), // Default
      }),
      /**
       * When using JSON mode, you must also instruct the model to produce JSON
       * yourself via a system or user message. Without this, the model may generate
       * an unending stream of whitespace until the generation reaches the token limit,
       * resulting in a long-running and seemingly "stuck" request.
       *
       * Also note that the message content may be partially cut off if
       * finish_reason="length", which indicates the generation exceeded max_tokens or
       * the conversation exceeded the max context length.
       */
      z.object({
        type: z.literal('json_object'),
      }),
      /**
       * [OpenAI Structured Outputs, 2024-08-06]
       * Whether to enable strict schema adherence when generating the output.
       * If set to true, the model will always follow the exact schema defined
       * in the schema field.
       * Only a subset of JSON Schema is supported when strict is true.
       */
      z.object({
        type: z.literal('json_schema'),
        json_schema: z.object({
          name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
          description: z.string().optional(),
          schema: z.json().optional(), // JSON Mode: schema
          strict: z.boolean().optional(),
        }),
      }),
    ]).optional(),
    web_search_options: z.object({
      /**
       * High level guidance for the amount of context window space to use for the search. One of low, medium, or high. medium is the default.
       */
      search_context_size: z.enum(['low', 'medium', 'high']).optional(),
      /**
       * Approximate location parameters for the search.
       */
      user_location: z.object({
        type: z.literal('approximate'),
        approximate: z.object({
          city: z.string().optional(),      // free text for the city of the user, e.g. 'San Francisco'
          country: z.string().optional(),   // two-letter ISO country code of the user, e.g. 'US'
          region: z.string().optional(),    // free text, e.g. 'California'
          timezone: z.string().optional(),  // IANA timezone of the user, e.g. 'America/Los_Angeles'
        }),
      }).nullable().optional(),
    }).optional(),

    // -- Vendor-specific extensions to the request --

    // [OpenRouter, 2026-09-08] server-tool step budget, shared by every 'openrouter:*' tool; default and cap 30 upstream, enforced one above the number set (aix.wiretypes.openrouter.ts)
    max_tool_calls: z.number().int().min(1).max(30).optional(),

    // [OpenRouter, 2025-10-22] OpenRouter-specific plugins parameter for web search and other hosted tools
    // [OpenRouter, 2026-09-08] the 'web' plugin is deprecated upstream in favor of the 'openrouter:web_search' tool; kept for endpoints without tool support
    plugins: z.array(z.union([
      z.object({
        id: z.literal('web'),
        engine: z.enum(['native', 'exa']).optional(), // search engine: 'native', 'exa', or undefined (auto)
        max_results: z.number().int().positive().optional(), // defaults to 5
        search_prompt: z.string().optional(), // custom search prompt
      }),
      // [OpenRouter, 2026-02-06] Auto-fixes malformed JSON/tool calls from providers - DISABLED for now
      // z.object({
      //   id: z.literal('response-healing'),
      //   enabled: z.boolean().optional(),
      // }),
    ])).optional(),

    // [OpenRouter, 2026-07-11] Sticky client session id (<=256 chars): an opaque CLIENT-GENERATED id
    // (OpenRouter never issues one) that sticky-routes same-id requests to the same upstream provider,
    // which is what keeps prompt-cache hits alive (caches don't transfer across providers)
    session_id: z.string().optional(),

    // [OpenRouter, 2026-02-06] Provider routing preferences
    provider: z.object({
      require_parameters: z.boolean().optional(), // Only route to providers supporting all request params (strict mode)
      allow_fallbacks: z.boolean().optional(), // Whether to allow backup providers (default: true)
      data_collection: z.enum(['allow', 'deny']).optional(), // 'deny' = only use providers that don't train on user data
      sort: z.union([
        z.enum(['price', 'throughput', 'latency']), // Simple sort preference
        z.object({
          by: z.enum(['price', 'throughput', 'latency']).optional(),
          partition: z.enum(['model', 'none']).optional(),
        }),
      ]).optional(),
      order: z.array(z.string()).optional(), // Ordered list of provider slugs to prefer
      ignore: z.array(z.string()).optional(), // Provider slugs to skip
      quantizations: z.array(z.enum(['int4', 'int8', 'fp4', 'fp6', 'fp8', 'fp16', 'bf16', 'fp32', 'unknown'])).optional(),
    }).optional(),

    // [OpenRouter, 2026-02-06] Debug - echoes what OR sent upstream; not wired, use requestBodyOverride to inject ad-hoc
    debug: z.object({
      echo_upstream_body: z.boolean().optional(),
    }).optional(),

    // [Perplexity, 2025-06-23] Perplexity-specific search parameters
    search_mode: z.enum(['academic']).optional(), // Academic filter for scholarly sources
    search_after_date_filter: z.string().optional(), // Date filter in MM/DD/YYYY format

    // [Moonshot, 2026-01-26] Kimi K2.5 thinking mode control
    // [Z.ai, 2025-xx] GLM thinking mode: type 'enabled' | 'disabled'
    // [DeepSeek, 2026-04-23] V4 thinking mode: same binary shape; depth is controlled via top-level `reasoning_effort`
    thinking: z.object({
      type: z.enum(['enabled', 'disabled']).optional(), // [Z.ai] may be omitted when only clear_thinking is sent
      clear_thinking: z.boolean().optional(), // [Z.ai] false: keep the reasoning_content sent back on earlier turns
    }).optional(),

    // [Alibaba, 2026-06-26] Qwen (and DashScope-hosted third-party) thinking toggle via compatible-mode; Qwen ignores `reasoning_effort`
    enable_thinking: z.boolean().optional(),

    // [NVIDIA NIM, 2026-07-25] vLLM-style chat template kwargs - the inner key is model-family-specific
    // (verified live: `{thinking: false}` suppresses `reasoning_content` on Nemotron 3; accepted as a no-op elsewhere)
    chat_template_kwargs: z.record(z.string(), z.union([z.boolean(), z.string(), z.number()])).optional(),

    seed: z.number().int().optional(),
    stop: z.array(z.string()).optional(), // Up to 4 sequences where the API will stop generating further tokens.
    user: z.string().optional(),
    // IGNORING: safety_identifier: z.string().optional(),
    // IGNORING: prompt_cache_key: z.string().optional(),

    // (deprecated upstream, OMITTED BY CHOICE): function_call and functions

    // (OMITTED BY CHOICE) advanced model configuration
    // frequency_penalty: z.number().min(-2).max(2).optional(), // Defaults to 0
    // presence_penalty: z.number().min(-2).max(2).optional(),  // Defaults to 0
    // logit_bias: z.record(z.number()).optional(),
    // logprobs: z.boolean().optional(), // Defaults to false
    // top_logprobs: z.number().int().min(0).max(20).optional(),

    // (OMITTED BY CHOICE) advanced API configuration
    // store: z.boolean().optional(), // Defaults to false. Whether or not to store the output of this chat completion request for use in our model distillation or evals products.
    // metadata: z.record(z.string(), z.any()).optional(), // Developer-defined tags and values used for filtering completions in [the dashboard](https://platform.openai.com/completions)
    service_tier: OpenAIWire_ServiceTier_schema.nullish(), // [2026-09-03]

  });

  /// Response

  const FinishReason_Enum = z.enum([
    'stop', // natural completion, or stop sequence hit
    'length', // max_tokens exceeded
    'tool_calls', // the model called a tool
    'content_filter', // upstream content was omitted due to a flag from content filters

    // Disabling Function Call, OMITTED BY CHOICE
    // 'function_call', // (deprecated) the model called a function

    // Extensions // disabled: we now use a string union to accept any value without breaking
    // '', // [LocalAI] bad response from LocalAI which breaks the parser
    // 'COMPLETE', // [OpenRouter->Command-R+]
    // 'STOP', // [OpenRouter->Gemini]
    // 'end_turn', // [OpenRouter->Anthropic]
    // 'eos', // [OpenRouter->Phind]
    // 'error', // [OpenRouter] their network error
    // 'stop_sequence', // [OpenRouter->Anthropic] added 'stop_sequence' which is the same as 'stop'
  ]);

  const Usage_schema = z.object({
    prompt_tokens: z.number(),
    completion_tokens: z.number(),
    total_tokens: z.number()
      .optional(), // [OpenAI-compatible relays, 2026-10] omitted; never read

    // [OpenAI, 2024-10-01] breaks down the input tokens into components
    prompt_tokens_details: z.object({
      audio_tokens: z.number().optional()
        .nullable(), // [Arcee, 2026-04-02]
      cached_tokens: z.number().optional()
        .nullable(), // [Arcee, 2026-04-02]
      // [OpenRouter, 2026-07-10] tokens written to the prompt cache (paid-write providers: Anthropic, Qwen)
      cache_write_tokens: z.number().optional()
        .nullable(),
    }).optional()
      .nullable(), // [2025-06-02] Chutes.ai using slang server returns null for prompt_tokens_details

    // [OpenAI o1, 2024-09-12] breaks down the completion tokens into components
    completion_tokens_details: z.object({
      reasoning_tokens: z.number().optional() // [Discord, 2024-04-10] reported missing
        .nullable(), // [Arcee, 2026-04-02]
      // text_tokens: z.number().optional(), // [Discord, 2024-04-10] revealed as present on custom OpenAI endpoint - not using it here yet
      audio_tokens: z.number().optional() // [OpenAI, 2024-10-01] audio tokens used in the completion (charged at a different rate)
        .nullable(), // [Arcee, 2026-04-02]
      image_tokens: z.number().optional() // [OpenRouter, 2026-02-06] confirmed: image tokens in image generation output
        .nullable(), // [Arcee, 2026-04-02]
      // DO-NOT-CARE: we do NOT care at all about these, for predicted outputs (probably unsupported now)
      // accepted_prediction_tokens: z.number().optional(), // [OpenAI, 2024-11-05] Predicted Outputs
      // rejected_prediction_tokens: z.number().optional(), // [OpenAI, 2024-11-05] Predicted Outputs
    }).optional() // not present in other APIs yet
      .nullable(), // [2025-06-02] no issues yet, but preventive

    // [DeepSeek, 2024-08-02] context caching on disk
    prompt_cache_hit_tokens: z.number().optional(),
    prompt_cache_miss_tokens: z.number().optional(),

    // [Perplexity, 2025-10-20] cost breakdown (object format)
    // [OpenRouter, 2025-01-22] cost as direct number
    cost: z.union([
      z.number(), // OpenRouter sends cost as a number directly
      z.string(), // [OpenAI-compatible relays, 2026-11] a decimal string, e.g. "0.004044348"
      z.looseObject({
        input_tokens_cost: z.number().optional(),
        output_tokens_cost: z.number().optional(),
        request_cost: z.number().optional(),
        total_cost: z.number().optional(),
      }),
    ]).nullish(),

    // [OpenRouter, 2026-09-08] server tools ('openrouter:web_search' / 'web_fetch') counters; web_search_requests is also reported for the legacy 'web' plugin.
    // tool_calls_*: the calls OpenRouter runs itself, of any server tool (search, fetch, datetime, image generation, ...); absent when the provider runs them natively
    server_tool_use_details: z.object({
      web_search_requests: z.number().nullish(),
      tool_calls_requested: z.number().nullish(),
      tool_calls_executed: z.number().nullish(),
    }).nullish(),

    // [OpenRouter, 2025-10-22] additional usage fields when used with Chutes
    // is_byok: z.boolean().optional(), // Bring Your Own Key indicator
    // cost_details: z.object({
    //   upstream_inference_cost: z.number().optional(),
    //   upstream_inference_prompt_cost: z.number().optional(),
    //   upstream_inference_completions_cost: z.number().optional(),
    // }).optional(),
  }).nullable();

  /**
   * NOTE: this is effectively the OUTPUT message (from the Chat Completion output object).
   * - 2025-03-11: the docs show that 'role' is not mandated to be 'assistant' anymore and could be different
   */
  const ChoiceMessage_NS_schema = OpenAIWire_Messages.AssistantMessage_schema.extend({
    //
    // IMPORTANT - this message *extends* the AssistantMessage_schema, to inherit all fields while performing any other change
    //

    // .string, instead of .assistant -- but we keep it strict for now, for parser correctness
    // role: z.string(),

    // .optional: when parsing a non-streaming message with just a FC, the content can be missing
    content: z.string().nullable().optional()
      // [Mistral, 2025-10-15] Mistral SPEC-BREAKING thinking fragments (non-streaming)
      .or(z.array(z.object({
        type: z.string(), // 'thinking' or 'text', but relaxed
        thinking: z.array(z.object({
          type: z.string(),
          text: z.string(),
        })).optional(),
        text: z.string().optional(), // for type: 'text' blocks
      }))),

    /**
     * [OpenAI, 2025-03-11] Annotations
     * This is a full assistant message, which is parsed by the non-streaming parser.
     */
    annotations: z.array(OpenAIWire_ContentParts.OpenAI_AnnotationObjectOrNull_schema).nullable().optional(),

    /**
     * [OpenAI, 2024-10-17] Audio output (non-streaming only)
     * If the audio output modality is requested, this object contains data about the audio response from the model
     */
    audio: z.object({
      id: z.string(),
      data: z.string(), // Base64 encoded audio data
      transcript: z.string().optional(),
      expires_at: z.number(), // Unix timestamp
    }).nullable().optional(),

    /**
     * [OpenRouter, 2025-12-31] Extension for Image generation output (non-streaming)
     */
    images: z.array(z.object({
      image_url: z.object({
        url: z.string(), // base64 data URL like "data:image/png;base64,..."
      }),
    })).optional(),

    /**
     * [2026-08-16] Plain reasoning text, sent INSTEAD of reasoning_content by some hosts (non-streaming): Modular Cloud
     * z-ai/glm-5.2 + moonshotai/kimi-k2.7-code (reasoning_content: null there), Groq + Cerebras gpt-oss-120b, TogetherAI
     * DeepSeek-V4-Flash. OpenRouter/Nous send it too, duplicated in reasoning_details - the parser reads it as a fallback only.
     */
    reasoning: z.string().nullable().optional(),

  });

  const Choice_NS_schema = z.object({
    index: z.number(),

    // NOTE: the OpenAI api does not force role: 'assistant', it's only induced
    // We recycle the assistant message response here, with either content or tool_calls
    message: ChoiceMessage_NS_schema,

    finish_reason: z.union([FinishReason_Enum, z.string()])
      .nullable(),
    // [OpenRouter] the provider's own finish reason, behind the normalized one: read on finish_reason 'error'
    native_finish_reason: z.string().nullish(),

    // (OMITTED BY CHOICE) We will not support logprobs for now, so it's disabled here and in the request
    // logprobs: z.any().nullable().optional() // Log probability information for the choice.
  });

  export type Response = z.infer<typeof Response_schema>;
  export const Response_schema = z.object({
    object: z.literal('chat.completion'),
    id: z.string(), // A unique identifier for the chat completion.

    /**
     * A list of chat completion choices. Can be more than one if n is greater than 1.
     */
    choices: z.array(Choice_NS_schema),

    model: z.string(), // The model used for the chat completion.
    usage: Usage_schema.optional(), // If requested
    created: z.number(), // The Unix timestamp (in seconds) of when the chat completion was created.
    system_fingerprint: z.string().optional() // The backend configuration that the model runs with.
      .nullable(), // [Groq, undocumented OpenAI] fingerprint is null on some OpenAI examples too
    // service_tier: z.string().optional().nullable(), // OMITTED BY CHOICE

    // undocumented messages that are not part of the official schema, but can be found when the server sends and error
    error: z.any().optional(),
    warning: z.unknown().optional(),

    // [Perplexity] String array of citations, the first element is the first reference, i.e. '[1]'.
    // DEPRECATED: The citations field is being deprecated in favor of the new search_results field
    // citations: z.array(z.any()).optional()
    //   .nullable(), // [Arcee, 2026-04-02]
    // [Perplexity, 2025-06-23] Search results
    search_results: z.array(z.object({
      title: z.string().optional().nullable(), // Title of the search result
      url: z.string().optional().nullable(), // URL of the search result
      date: z.string().optional().nullable(), // Date of the search result, e.g. '2024-01-01'
    })).optional(),
  });

  /// Streaming Response

  const _UndocumentedError_schema = z.object({
    // (undocumented) first experienced on 2023-06-19 on streaming APIs
    message: z.string().optional(),
    type: z.string().optional(),
    param: z.string().nullable().optional(),
    code: z.string().nullable().optional()
      .or(z.number()), // [OpenRouter, 2024-11-21] code can be a number too

    // [OpenRouter, 2024-11-21] OpenRouter can have an additional 'metadata' field
    metadata: z.record(z.string(), z.any()).optional(),
  });

  const _UndocumentedWarning_schema = z.string();

  /* Note: this is like the predicted function call, but with fields optional,
     as after the first chunk (which carries type and id), the model will just emit
     some index and function.arguments

     Note2: we found issues with Together, Openrouter, Mistral, and others we don't remember
     This object's status is really a mess for OpenAI and their downstream 'compatibles'.
   */
  const ChunkDeltaToolCalls_schema = z.object({
    index: z.number() // index is not present in non-streaming calls
      .optional(), // [Mistral] not present

    type: z.enum([
      'function',
      'builtin_function', // [Moonshot, 2025-11-09] (S-parse) Support Moonshot-over-OpenAI builtin tools (builtin_function)
    ]).nullish(), // [NVIDIA, 2026-11-11] null on the argument chunks (z-ai/glm-5.3-flash)

    id: z.string().nullish(), // id of the tool call - set likely only in the first chunk; null afterwards on Alibaba (qwen3.7-*, qwen3.8-max), Fireworks (minimax-m3), NVIDIA

    function: z.object({
      /**
       * Empirical observations:
       * - the name field seems to be set, in full, in the first call
       * - [TogetherAI] added .nullable() - exclusive with 'arguments'
       */
      name: z.string().optional().nullable(),
      /**
       * Note that the model does not always generate valid JSON, and may hallucinate parameters
       * not defined by your function schema.
       * Validate the arguments in your code before calling your function.
       * [TogetherAI] added .nullable() - exclusive with 'name'
       */
      arguments: z.string().optional().nullable(),
    }),
  });

  const ChunkDelta_schema = z.object({
    role: z.literal('assistant').optional()
      .nullable(), // [Deepseek] added .nullable()
    // delta-text content
    content: z.string().nullish()
      // [Mistral, 2025-10-15] Mistral SPEC-BREAKING thinking fragments
      .or(z.array(z.object({
        type: z.string(), // 'thinking' or 'text', but relaxed
        thinking: z.array(z.object({
          type: z.string(),
          text: z.string(),
        })).optional(),
        text: z.string().optional(), // [Mistral, 2026-11-17] for type: 'text' blocks - Mistral Large 4 sends the first answer chunk beside the last thinking block
      }))),
    // delta-reasoning content
    reasoning_content: z.string().nullable().optional(), // [Deepseek, 2025-01-20]
    // [OpenRouter, 2025-01-20] Reasoning traces
    reasoning_details: z.array(OpenAIWire_ContentParts.OpenRouter_ReasoningDetail_schema).nullish(),
    // [2026-08-16, Modular] plain reasoning text, sent instead of reasoning_content by some hosts (Modular glm-5.2/kimi-k2.7-code, Groq + Cerebras gpt-oss-120b, Together DeepSeek-V4-Flash; OpenRouter duplicates it in reasoning_details)
    reasoning: z.string().nullable().optional(),
    // delta-tool-calls content
    tool_calls: z.array(ChunkDeltaToolCalls_schema).optional()
      .nullable(), // [TogetherAI] added .nullable(), see https://github.com/togethercomputer/together-python/issues/160
    refusal: z.string().nullable().optional(), // [OpenAI, 2024-10-01] refusal message
    /**
     * [OpenAI, 2025-03-11] Annotations
     * not documented yet in the API guide; shall improve this once defined
     */
    annotations: z.array(OpenAIWire_ContentParts.OpenAI_AnnotationObjectOrNull_schema).optional(),
    /**
     * [OpenAI, 2024-10-17] Audio streaming
     * NOTE: this has been observed from the stream on 2025-10-13 - seems the same as the NS version
     */
    audio: z.object({
      id: z.string().optional(), // omitted in subsequent chunks
      data: z.string().optional(), // incremental base64 audio data
      transcript: z.string().optional(), // incremental transcript
      expires_at: z.number().optional(), // seems to be only in the last chunk
    }).optional()
      .nullable(), // [Arcee, 2026-04-02]
    /**
     * [OpenRouter, 2025-12-31] Extension for Image generation output
     */
    images: z.array(z.object({
      image_url: z.object({
        url: z.string(), // base64 data URL like "data:image/png;base64,..."
      }),
    })).optional(),
  });

  const ChunkChoice_schema = z.object({
    index: z.number()
      .optional(), // [OpenRouter] added .optional() which implies index=0 I guess

    // A chat completion delta generated by streamed model responses.
    delta: ChunkDelta_schema,

    finish_reason: z.union([FinishReason_Enum, z.string()])
      .nullable()   // very common, e.g. Azure
      .optional(),  // [OpenRouter] added .optional() which only has the delta field in the whole chunk choice
    // [OpenRouter] the provider's own finish reason, behind the normalized one: read on finish_reason 'error'
    native_finish_reason: z.string().nullish(),

    // (OMITTED BY CHOICE) We will not support logprobs for now, so it's disabled here and in the request
    // logprobs: z.any().nullable().optional() // Log probability information for the choice.
  });

  export const ChunkResponse_schema = z.object({
    object: z.enum([
      'chat.completion.chunk',
      'chat.completion', // [Perplexity] sent an email on 2024-07-14 to inform them about the misnomer
      /**
       * [Perplexity, 2025-10-20] Undocumented full-response-like message type
       * - it's a .chunk, delta with delta='', and finish_reason set (to 'stop') and 'usage.costs' set
       */
      'chat.completion.done',
      '', // [Azure] bad response: the first packet communicates 'prompt_filter_results'
    ])
      // .or(z.string()) // [Perplexity, 2025-10-20] future resiliency post perplexity still breaking the openai compatibility
      .optional(), // [FastAPI, 2025-04-24] the FastAPI dialect sadly misses the 'chat.completion.chunk' type
    id: z.string()
      .optional(), // [OpenAI-compatible relays, 2026-10] omitted on the usage chunk, at times on every chunk; read only when set

    /**
     * A list of chat completion choices.
     * Can contain more than one elements if n is greater than 1.
     * Can also be empty for the last chunk if you set stream_options: {"include_usage": true}
     */
    choices: z.array(ChunkChoice_schema),

    model: z.string() // The model used for the chat completion.
      .optional(), // [OpenAI-compatible relays, 2026-10] omitted on the usage chunk, at times on every chunk; read only when set
    usage: Usage_schema.optional(), // If requested
    created: z.number() // The Unix timestamp (in seconds) of when the chat completion was created.
      .optional(), // [FastAPI, 2025-04-24] the FastAPI dialect sadly misses the 'created' field
    system_fingerprint: z.string().optional() // The backend configuration that the model runs with.
      .nullable(), // [Grow, undocumented OpenAI] fingerprint is null on some OpenAI examples too
    // service_tier: z.unknown().optional(),

    // [OpenAI] undocumented streaming messages
    error: _UndocumentedError_schema.optional(),
    warning: _UndocumentedWarning_schema.optional(),

    // [Groq] undocumented statistics message
    x_groq: z.object({
      id: z.string().optional(),
      usage: z.object({
        queue_time: z.number().optional(),
        prompt_tokens: z.number().optional(),
        prompt_time: z.number().optional(),
        completion_tokens: z.number().optional(),
        completion_time: z.number().optional(),
        total_tokens: z.number().optional(),
        total_time: z.number().optional(),
      }).optional(),
      queue_length: z.number().optional(),
    }).optional(),

    // [Perplexity] String array of citations, the first element is the first reference, i.e. '[1]'.
    // DEPRECATED: The citations field is being deprecated in favor of the new search_results field
    // citations: z.array(z.any()).optional()
    //   .nullable(), // [Arcee, 2026-04-02]
    // [Perplexity, 2025-06-23] Search results
    search_results: z.array(z.object({
      title: z.string().optional().nullable(), // Title of the search result
      url: z.string().optional().nullable(), // URL of the search result
      date: z.string().optional().nullable(), // Date of the search result, e.g. '2024-01-01'
    })).optional(),
  });

}


//
// Images > Create Image
// https://platform.openai.com/docs/api-reference/images/create
//
export namespace OpenAIWire_API_Images_Generations {

  /** GPT Image family models - shared between this namespace, Images_Edits, and the Responses image_generation tool. */
  export const GptImageModels_schema = z.enum([
    'gpt-image-2.6-flare', // 2026-11-04 - fast iteration; +'complexity' (low|medium|high, default high, not sent); ~4x/3x the 2.5 tokens at 'low'/'medium', same from 'high' up
    'gpt-image-2.6-sunburst', // 2026-11-04 - same price/tokens as flare, 2-4x latency, for detailed visual work
    'gpt-image-2.5-flare', // 2026-09-08 - fast, the T2I default; +'xhigh'/'max' quality, arbitrary WxH sizes (mult of 16, 1:3..3:1, <=3840)
    'gpt-image-2.5-sunburst', // 2026-09-08 - same price/tokens as flare, ~2x latency, tuned for edit precision
    'gpt-image-2', // leaves OpenAI on 2027-02-10 (Azure: 2027-03-01)
    'gpt-image-1.5', // left OpenAI on 2026-12-01 (Azure: 2027-03-01)
    'gpt-image-1-mini', // left OpenAI on 2026-12-01 (Azure: 2027-03-01)
  ]);

  export type Request = z.infer<typeof Request_schema>;
  const Request_schema = z.object({

    // 32,000 for the gpt-image family
    prompt: z.string().max(32000),

    // DALL·E 2/3 were removed from the API on 2026-05-12
    model: GptImageModels_schema.optional(),

    // The number of images to generate. Must be between 1 and 10.
    n: z.number().min(1).max(10).nullable().optional(),

    // Image quality
    quality: z.enum([
      'auto',                   // default
      'max', 'xhigh',           // gpt-image-2.5 and 2.6 only (400 on older)
      'high', 'medium', 'low',
    ]).optional(),

    // GPT Image models always return base64 and reject this parameter ('Unknown parameter'); kept for the LocalAI dialect
    response_format: z.enum(['url', 'b64_json']).optional(),

    // size of the generated images - the API also accepts arbitrary WxH (multiples of 16, 1:3..3:1, longest edge 3840), not exposed yet
    size: z.enum([
      'auto',       // default if omitted
      '1024x1024',
      '1536x1024',  // landscape
      '1024x1536',  // portrait
      '256x256',    // LocalAI only
      '512x512',    // LocalAI only
    ]).optional(),

    // optional unique identifier representing your end-user
    user: z.string().optional(),


    // -- GPT Image specific parameters --

    // Allows to set transparency (in that case, format = png or webp)
    background: z.enum(['transparent', 'opaque', 'auto' /* default */]).optional(),

    // Control the content-moderation level for images generated by GPT Image models.
    moderation: z.enum(['low', 'auto' /* default */]).optional(),

    // The format in which the generated images are returned
    output_format: z.enum(['png' /* default */, 'jpeg', 'webp']).optional(),

    // WEBP/JPEG compression level for GPT Image models
    output_compression: z.number().min(0).max(100).int().optional(),

  });

  export type Response = z.infer<typeof Response_schema>;
  export const Response_schema = z.object({
    created: z.number(),
    data: z.array(z.object({
      b64_json: z.string().optional(),
      revised_prompt: z.string().optional(),
      url: z.url().optional(), // if the response_format is 'url' - DEPRECATED
    })),

    // gpt-image only
    usage: z.object({
      total_tokens: z.number(),
      input_tokens: z.number() // images + text tokens in the input prompt
        .optional(), // [LocalAI, 2025-11-18] made optional
      output_tokens: z.number() // image tokens in the output image
        .optional(), // [LocalAI, 2025-11-18] made optional
      input_tokens_details: z.object({
        text_tokens: z.number(),
        image_tokens: z.number().optional(), // present if editing
      }).optional(),
    }).optional(),
  });

}

// Images > Edit Image
export namespace OpenAIWire_API_Images_Edits {

  export type Request = z.infer<typeof Request_schema>;

  /**
   * This API method only accepts 'multipart/form-data' requests.
   * The request body must be a FormData object, which we build outside.
   * The spec below represents the first part.
   */
  export const Request_schema = z.object({

    // 32,000 for the gpt-image family
    prompt: z.string().max(32000),

    // image: file | file[] - REQUIRED - Handled as file uploads in FormData ('image' field)

    // mask: file - OPTIONAL - Handled as file upload in FormData ('mask' field)

    model: OpenAIWire_API_Images_Generations.GptImageModels_schema.optional(),

    // Number of images to generate, between 1 and 10
    n: z.number().min(1).max(10).nullable().optional(),

    // Image quality
    quality: z.enum([
      'auto',                   // default
      'max', 'xhigh',           // gpt-image-2.5 and 2.6 only (400 on older)
      'high', 'medium', 'low',
    ]).optional(),

    // size of the generated images
    size: z.enum([
      'auto',       // default if omitted
      '1024x1024',
      '1536x1024',  // landscape
      '1024x1536',  // portrait
    ]).optional(),

    // optional unique identifier representing your end-user
    user: z.string().optional(),

  });

  // The response schema is identical to OpenAIWire_API_Images_Generations.Response_schema
  export type Response = OpenAIWire_API_Images_Generations.Response;

}


//
// Models > List Models
//
export namespace OpenAIWire_API_Models_List {

  export type Model = z.infer<typeof Model_schema>;
  const Model_schema = z.object({
    id: z.string(),
    object: z.literal('model'),
    created: z.number().optional(),
    // [dialect:OpenAI] 'openai' | 'openai-dev' | 'openai-internal' | 'system'
    owned_by: z.string().optional(),

    // **Extensions**
    // [Openrouter] non-standard - commented because dynamically added by the Openrouter vendor code
    // context_length: z.number().optional(),
  });

  export type Response = z.infer<typeof Response_schema>;
  const Response_schema = z.object({
    object: z.literal('list'),
    data: z.array(Model_schema),
  });

}


//
// Chat > Responses API
//
export namespace OpenAIWire_Responses_Items {

  // Parts - Input

  const Input_TextPart_schema = z.object({
    type: z.literal('input_text'),
    text: z.string(),
  });

  const Input_ImagePart_schema = z.object({
    type: z.literal('input_image'),
    detail: z.enum(['auto', 'low', 'high']).optional(), // defaults to 'auto'
    image_url: z.string().optional(), // URL or base64 encoded image in a data URL.
    file_id: z.string().optional(),
  });

  const Input_FilePart_schema = z.object({
    type: z.literal('input_file'),
    file_data: z.string().optional(), // content of the file
    file_id: z.string().optional(), // ID of the file
    filename: z.string().optional(), // name of the file
    // mime_type: z.string().optional(), // [?XAI] optional MIME type for inline uploads (e.g. "application/pdf")
  });


  // Parts - Output

  export const ContentItem_TextPart_schema = z.object({
    type: z.literal('output_text'),
    text: z.string(),
    annotations: z.array(z.discriminatedUnion('type', [
      // Annotation_UrlCitation_schema
      z.object({
        type: z.literal('url_citation'),
        url: z.string(),
        title: z.string().optional(), // [xAI] xAI doesn't always send title
        start_index: z.int().optional(),
        end_index: z.int().optional(),
      }),
      // Annotation_ContainerFileCitation_schema
      z.object({
        type: z.literal('container_file_citation'),
        container_id: z.string(),
        file_id: z.string(),
        filename: z.string().optional(),
        start_index: z.int().optional(),
        end_index: z.int().optional(),
      }),
      // Annotation_FileCitation_schema
      z.object({
        type: z.literal('file_citation'),
        file_id: z.string(),
        filename: z.string().optional(),
        start_index: z.int().optional(),
        end_index: z.int().optional(),
      }),
      // Annotation_FilePath_schema
      z.object({
        type: z.literal('file_path'),
        file_id: z.string(),
        start_index: z.int().optional(),
        end_index: z.int().optional(),
      }),
    ]).catch((ctx) => {
      console.log('[DEV] AIX: OpenAI Responses: unknown annotation type, ignoring:', (ctx.value as any)?.type);
      return { type: 'file_path', file_id: '' }; // a shape the parser ignores: a url_citation stand-in was emitted as an empty citation
    })).optional(),
    // [DO-NOT-CARE] // logprobs: ...
  });

  export const ContentItem_RefusalPart_schema = z.object({
    type: z.literal('refusal'),
    refusal: z.string(), // explanation
  });

  export const _ContentItem_Parts_schema = z.union([
    ContentItem_TextPart_schema,
    ContentItem_RefusalPart_schema,
  ]);

  export const ReasoningItem_SummaryTextPart_schema = z.object({
    type: z.literal('summary_text'),
    text: z.string(), // summary text
  });


  // Output Items: Content ('message': ['output_text', 'refusal']), Reasoning ('reasoning': [ReasoningItemSummaryTextPart_schema]), Function Call ('function_call': [OutputFunctionCallItem_schema]), and more

  /**
   * Output item 'status' values are EMPIRICAL, and vendors invent new ones per item type (xAI especially).
   * A closed enum fails the whole OutputItem union, which kills the stream and loses an otherwise-good
   * response, so an unobserved value degrades to undefined ('no status known') with a log, never a throw.
   * Rule: list only values actually seen for THAT item type - the fallback covers the rest.
   * NOTE: the item union is discriminated by type: a plain union runs every branch, and their fallbacks log for valid items.
   */
  const _outputItemStatus_schema = <const T extends readonly [string, ...string[]]>(itemType: string, statuses: T) =>
    z.enum(statuses).optional().catch((ctx) => {
      console.log(`[DEV] AIX: OpenAI Responses: unknown item status (matching '${itemType}'), ignoring:`, ctx.value);
      return undefined;
    });

  const _OutputItemBase_schema = z.object({
    // NOTE: no 'failed' here - not observed on the items that use this base ('message', 'reasoning', 'function_call'),
    // which have no server-side execution to fail; the hosted-tool items below redefine this with what they do emit
    status: _outputItemStatus_schema('*', [
      'in_progress', 'completed', 'incomplete', // base
    ]),
  });

  const OutputContentItem_schema = _OutputItemBase_schema.extend({
    type: z.literal('message'),
    id: z.string(), // unique ID of the output item
    role: z.literal('assistant'), // [?XAI] also 'tool'?
    content: z.array(_ContentItem_Parts_schema)
      .optional(), // [Sakana Namazu] absent when the item opens ('response.output_item.added')
    phase: z.enum(['commentary', 'final_answer']).or(z.string()) // [OpenAI, 2026-03-03] message phase indicator for multi-phase responses
      .nullish(), // [Responses-compatible relays] null
  });

  export type OutputReasoningItem = z.infer<typeof OutputReasoningItem_schema>;
  export const OutputReasoningItem_schema = _OutputItemBase_schema.extend({
    type: z.literal('reasoning'),
    /**
     * ID seems missing from the reasoning output (at least in response.reasoning_summary_part.added),
     * but the docs say it's required as input?
     * 2026-01-22: re-enabled with nullish, as XAI lists it as required
     */
    id: z.string().optional(),
    summary: z.array(ReasoningItem_SummaryTextPart_schema) // summary of the reasoning
      .optional(), // [Sakana Namazu] absent when the item opens ('response.output_item.added')
    encrypted_content: z.string().nullish(), // populated when a response is generated with reasoning.encrypted_content in the include
  });

  export type OutputFunctionCallItem = z.infer<typeof OutputFunctionCallItem_schema>;
  const OutputFunctionCallItem_schema = _OutputItemBase_schema.extend({
    type: z.literal('function_call'),
    id: z.string().optional(), // unique ID of the output item - optional when looped back to input
    call_id: z.string(), //  unique ID of the function tool call -- same as ID? verify
    name: z.string(), // name of the function to call
    arguments: z.string(), // FC args STRING (Responses) - JSON string of the arguments to pass to the function
  });


  // const OutputFileSearchCallItem_schema = _OutputItemBase_schema.extend({
  //   type: z.literal('file_search_call'),
  //   id: z.string(),
  //   // OpenAI vector store feature - not implemented
  // });

  const OutputWebSearchCallItem_schema = _OutputItemBase_schema.extend({
    type: z.literal('web_search_call'),
    id: z.string(), // unique ID of the output item

    // BREAKING CHANGE from OpenAI - 2025-12-11
    // redefining the following because we need 'searching' too here (seen during web search streaming)
    // [XAI] 2025-01-23: added 'failed' as xAI returns this when web search fails
    status: _outputItemStatus_schema('web_search_call', [
      'searching', // 2025-12-11: seen on OpenAI for `web_search_call` items when used with GPT 5.2 Pro, with web search on
      'failed', // 2025-01-23: seen on xAI for `web_search_call` items when web search fails
      'in_progress', 'completed', 'incomplete', // base
    ]),

    // action may be present with `include: ['web_search_call.action.sources']`
    action: z.union([

      // Action type: 'search' - lists all the search results of a web search, once done
      z.object({
        type: z.literal('search'),
        // the search queries, e.g. ["Enrico Ros", "Enrico Ros person", "Enrico Ros biography", "site:linkedin.com Enrico Ros"]
        queries: z.array(z.string()).optional(),
        // [OpenAI 2026-03-xx] DEPRECATED query might not always be present in done event
        query: z.string().optional(),
        // the output websites, if any [{"type":"url","url":"https://www.enricoros.com/"}, {"type":"url","url": "https://linkedin.com/in/enricoros/"}, ...]
        // [OpenAI 2026-04-23, GPT-5.5] new source types: { type: 'api', name: 'oai-calculator' } for hosted-tool invocations (no url)
        sources: z.array(z.object({
          type: z.enum(['url', 'api']).or(z.string()).optional(), // 'url' (default) | 'api' (GPT-5.5 hosted tools) | future types
          url: z.string().nullish(), // optional: 'api' sources have no url, only name
          name: z.string().nullish(), // for 'api' sources (e.g., 'oai-calculator')
          // [OpenAI 2026-03-xx] not present anymore
          // title: z.string().optional(),
          // snippet: z.string().optional(),
          // start_index: z.number().optional(),
          // end_index: z.number().optional(),
        })).optional(),
      }),

      // Action type: 'open_page' - opens/visits a specific web page
      z.object({
        type: z.literal('open_page'),
        url: z.string().nullish(), // URL to open (can be null in some cases; [Meta AI] absent on 'failed' opens)
      }),

      // Action type: 'find_in_page' - searches for a pattern within an opened page
      // [XAI] added 'find' as per their doc
      z.object({
        type: z.enum(['find_in_page', 'find']),
        pattern: z.string(), // text pattern to search for
        url: z.string(), // URL of the page being searched
      }),

    ]).optional().catch((ctx) => {
      console.log('[DEV] AIX: OpenAI Responses: unknown web_search_call action type, ignoring:', ctx.value);
      return undefined;
    }),
  });

  const OutputImageGenerationCallItem_schema = _OutputItemBase_schema.extend({
    type: z.literal('image_generation_call'),
    id: z.string(), // unique ID of the image generation call (output item ID)
    result: z.string().nullish(), // base64 image data when completed
    revised_prompt: z.string().nullish(), // the revised prompt used for generation
    // Docs: "in_progress" | "completed" | "generating" | "failed".
    status: _outputItemStatus_schema('image_generation_call', [
      'in_progress', 'completed', 'generating', 'failed',
      'incomplete', // defensive: not in docs for image_generation_call, but harmless to accept
    ]),
    // [OpenAI, 2026-10-13] set on status 'failed', which carries no result; the model then continues with text
    error: z.object({
      code: z.string().nullish(), // e.g. 'moderation_blocked'
      message: z.string().nullish(),
      // also: type ('image_generation_user_error'), param, moderation_details { categories, moderation_stage } - not read
    }).nullish().catch((ctx) => {
      console.log('[DEV] AIX: OpenAI Responses: unknown image_generation_call error shape, ignoring:', ctx.value);
      return undefined;
    }),
    // Echoed configuration from the tool request - the API returns these on the done item with
    // RESOLVED values (e.g. size:"auto" becomes "1536x1024"). Confirmed live on 2026-04-21 log.
    output_format: z.enum(['png' /* default */, 'jpeg', 'webp']).or(z.string()).nullish(), // the SDK also types 'gif' | 'svg'
    // NOTE: we also see the following echoed in the image_generation_call item, but don't make use of them for now
    // background: z.enum(['transparent', 'opaque', 'auto' /* default */]).optional(),
    // quality: z.enum(['auto', 'high', 'medium', 'low']).optional(),
    // size: z.enum(['1024x1024', '1024x1536', '1536x1024', 'auto']).or(z.string()).optional(),
    // action: z.enum(['generate', 'edit', 'auto']).or(z.string()).optional(),
  });

  // const OutputMCPCallItem_schema = _OutputItemBase_schema.extend({
  //   type: z.literal('mcp_call'),
  //   id: z.string(),
  //   // MCP (Model Context Protocol) calls - not implemented yet
  // });

  const OutputCodeInterpreterCallItem_schema = _OutputItemBase_schema.extend({
    type: z.literal('code_interpreter_call'),

    // override
    status: _outputItemStatus_schema('code_interpreter_call', [
      'interpreting', 'failed',
      'in_progress', 'completed', 'incomplete', // base
    ]),

    id: z.string(),
    container_id: z.string().nullish(),
    code: z.string().nullish(), // The code to run, or null if not available
    outputs: z.array(z.union([
      z.object({
        type: z.literal('logs'),
        logs: z.string(),
      }),
      z.object({
        type: z.literal('image'),
        url: z.string(),
      }),
    ])).nullish(),
  });

  const OutputCustomToolCallItem_schema = _OutputItemBase_schema.extend({
    type: z.literal('custom_tool_call'),
    id: z.string(), // unique ID of the custom tool call in the OpenAI platform
    call_id: z.string(), // identifier to map this custom tool call to a tool call output
    name: z.string(), // name of the custom tool being called (e.g., "x_user_search")
    input: z.string(), // the input for the custom tool call generated by the model

    // override - OpenAI doesn't document a status here (client-executed, nothing server-side to fail),
    // but xAI reuses this item to REPORT its own hosted x_* tools, which do fail
    status: _outputItemStatus_schema('custom_tool_call', [
      'failed', // 2026-08-14: seen on xAI for `x_user_search` when the hosted search fails
      'in_progress', 'completed', 'incomplete', // base
    ]),
  });


  // [OpenAI, 2026-12-11] Persistent reasoning timing items (kb/modules/LLM-openai-responses.md). No status, no deltas: each
  // arrives as an output_item.added/done pair. The feature is in beta, so nothing but the type is relied upon here.
  // The deadline item is the one that goes back (the conversation's first, on every later request in the mode): kept whole,
  // with the fields this build does not know, and validated for the id alone, which the API requires on replay.
  export type OutputReasoningDeadlineItem = z.infer<typeof OutputReasoningDeadlineItem_schema>;
  export const OutputReasoningDeadlineItem_schema = z.looseObject({
    type: z.literal('reasoning_deadline'),
    id: z.string(), // 'rd_...'
    deadline: z.string().optional(), // absolute UTC cutoff, ISO 8601
    reason: z.string().optional(), // 'activated' | 'turn_start' | 'updated'
  });
  const OutputCurrentTimeReminderItem_schema = z.object({
    type: z.literal('current_time_reminder'),
    id: z.string().optional(),
    current_time: z.string().optional(),
  });
  const OutputClockCallItem_schema = z.object({
    type: z.literal('clock_call'),
    id: z.string().optional(),
    call_id: z.string().optional(),
  });
  const OutputClockCallOutputItem_schema = z.object({
    type: z.literal('clock_call_output'),
    id: z.string().optional(),
    call_id: z.string().optional(),
    output: z.string().optional(), // the time the hosted clock returned
  });


  /**
   * Output Items:
   *
   * - Content Item
   *   - output_text part
   *   - refusal part
   *
   * - Reasoning Item
   *   - summary_text part
   *
   * - Function Call Item (no parts, details are inside)
   *
   */
  export type OutputItem = z.infer<typeof OutputItem_schema>;
  export const OutputItem_schema = z.discriminatedUnion('type', [
    // Text output
    OutputContentItem_schema, // assistant/tool message/refusal
    OutputReasoningItem_schema,

    // Client tool invocation output
    OutputFunctionCallItem_schema,

    // Hosted tools invocation output
    OutputImageGenerationCallItem_schema,
    OutputWebSearchCallItem_schema, // xAI/OpenAI
    OutputCodeInterpreterCallItem_schema, // OpenAI/xAI
    OutputCustomToolCallItem_schema, // xAI x_search uses this (x_user_search, etc.)

    // Persistent reasoning timing
    OutputReasoningDeadlineItem_schema,
    OutputCurrentTimeReminderItem_schema,
    OutputClockCallItem_schema,
    OutputClockCallOutputItem_schema,

    // Additional output items to be added later:
    // XAI: x_search_call = not documented, will need rev-eng

    // OutputFileSearchCallItem_schema,
    // OutputMCPCallItem_schema,
    // ComputerUseCallOutput_schema,
    // CodeInterpreterCallOutput_schema,
    // LocalShellCallOutput_schema,
    // MCPToolCallOutput_schema,
    // MCPListToolsOutput_schema,
    // MCPApprovalRequestOutput_schema,

  ]);

  /// Forward-compatibility: an output item type this build does not list must not kill the stream (as with Anthropic's blocks)

  /** Runtime set of the known output item types - derived from OutputItem_schema. */
  const _outputItemKnownTypes: ReadonlySet<string> = new Set<string>(
    OutputItem_schema.options.flatMap(option => [...option.shape.type.values]),
  );

  /**
   * Loose-parses output items of unknown types: a vendor adds item types with a feature, and a relay may pass through those of another.
   * Known types are excluded, so a malformed known item still fails validation instead of degrading silently.
   * `abort` and the union's error: for a parse failure to name the broken field of a known item (see wireKnownShapeError).
   */
  const _OutputItemUnknown_schema = z.looseObject({
    type: z.string().refine(type => !_outputItemKnownTypes.has(type), { abort: true }),
  });

  /** OutputItem with a loose fallback for unknown types, for what a vendor sends - parsers must gate on isKnownOutputItem() before processing. */
  export const OutputItemResilient_schema = z.union([OutputItem_schema, _OutputItemUnknown_schema], { error: wireKnownShapeError });

  export function isKnownOutputItem(item: z.infer<typeof OutputItemResilient_schema>): item is OutputItem {
    return _outputItemKnownTypes.has(item.type);
  }


  // Request 'Input' Item

  const _InputItem_schema = z.object({
    status: z.enum(['incomplete', 'in_progress', 'completed']).optional(),
  });

  export type UserItemMessage = z.infer<typeof UserItemMessage_schema>;
  const UserItemMessage_schema = _InputItem_schema.extend({
    type: z.literal('message'),
    role: z.enum(['user', 'system', 'developer']),
    content: z.array(z.union([
      Input_TextPart_schema,
      Input_ImagePart_schema,
      Input_FilePart_schema,
    ])),
  });

  export type FunctionToolCallOutput = z.infer<typeof FunctionToolCallOutput_schema>;
  const FunctionToolCallOutput_schema = _InputItem_schema.extend({
    type: z.literal('function_call_output'),
    id: z.string().optional(), // The unique ID of the function tool call output. Populated when this item is returned via API.
    output: z.string(), // FC-R response STRING (Responses) - a JSON string of the output of the function call
    call_id: z.string(), // unique ID of the function tool call generated by the model.
  });

  // Ignoring for now:
  // - type: 'file_search_call'
  // - type: 'computer_call'
  // - type: 'web_search_call'
  // - type: 'image_generation_call'
  // - type: 'code_interpreter_call'
  // - type: 'local_shell_call'
  // - type: 'local_shell_call_output'
  // - type: 'mcp_list_tools'
  // - type: 'mcp_approval_request'
  // - type: 'mcp_approval_response'
  // - type: 'mcp_call'


  /*
   * Old-style Item Message, used for compatibility with older APIs.
   *
   * NOTE: Over time we will move to the 'Item' type below, but it requires tracking lots
   * of 3rd party IDs (to messages, reasoning items, calls, etc.), which will be a vendor
   * lock-in potentially.
   *
   * In the meantime this is a way out of that.
   */
  export type InputMessage_Compat = z.infer<typeof InputMessage_Compat_schema>;

  const _InputMessage_Compat_Client_schema = z.object({
    type: z.literal('message'),
    role: z.enum(['user', 'system', 'developer']),
    // user/system/developer inputs: 'input_text', 'input_image', 'input_file'
    content: z.array(z.union([
      Input_TextPart_schema,
      Input_ImagePart_schema,
      Input_FilePart_schema,
    ])),
  });
  const _InputMessage_Compat_ModelOutputText_schema = z.object({
    type: z.literal('message'),
    role: z.literal('assistant'),
    // assistant inputs: 'output_text', 'refusal'
    content: z.array(_ContentItem_Parts_schema),
    // [OpenAI, 2026-02-24] message phase: 'commentary' (preambles/progress) vs 'final_answer'. gpt-5.4+ set
    // it on every assistant message; docs require resending it on replay (dropping it degrades performance).
    // Assistant messages only - the API 400s it on user/system/developer/function_call items.
    phase: z.enum(['commentary', 'final_answer']).optional(),
  });

  const InputMessage_Compat_schema = z.union([
    _InputMessage_Compat_Client_schema,
    _InputMessage_Compat_ModelOutputText_schema,
  ]);

  // Input Item (combined)

  export type InputItem = z.infer<typeof InputItem_schema>;
  export const InputItem_schema = z.union([
    // Old-style User/Assistant History
    // - user/system/developer (text / image / file)
    // - assistant output messages (output_text / refusal)
    InputMessage_Compat_schema,

    // Client Message (text / image / file)
    UserItemMessage_schema,
    // Client Tool Output
    FunctionToolCallOutput_schema,

    // Previous output
    OutputItem_schema,

    // Item Reference (not used yet):
    z.object({
      type: z.literal('item_reference'),
      id: z.string(), // ID of the item to reference
    }),
  ]);
}

export namespace OpenAIWire_Responses_Tools {

  // Custom tool definitions

  export const CustomFunctionTool_schema = z.object({
    type: z.literal('function'),
    name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    description: z.string(), // Used by the model to determine whether or not to call the function.
    parameters: z.object({
      type: z.literal('object'),
      properties: z.json().optional(), // FC-DEF params schema (Responses)
      required: z.array(z.string()).optional(),
      additionalProperties: z.boolean().optional(), // set to false by the adapter for strict tool invocations: undeclared here, the request parse stripped it
    }).optional(),
    strict: z.boolean().optional(), // enforce strict parameter validation
  });

  // const CustomTool_schema = z.object({
  //   type: z.literal('custom'),
  //   name: z.string(),
  //   description: z.string().optional(),
  //   format: z.object({
  //     type: z.enum(['text', 'grammar']),
  //     definition: z.string().optional(), // for grammar format
  //     syntax: z.enum(['lark', 'regex']).optional(), // for grammar format
  //   }).optional(),
  // });


  // Hosted tools definitions

  const WebSearchTool_schema = z.object({
    type: z.enum(['web_search', 'web_search_preview', 'web_search_preview_2025_03_11']),
    search_context_size: z.enum(['low', 'medium', 'high']).optional(),
    // [OpenAI] when unset, the API echoes the location it applies: { type: 'approximate', country: 'US' }, the other fields null
    user_location: z.object({
      type: z.literal('approximate'),
      // API echoes these as `null` when unset, not omitted - so .nullish()
      city: z.string().nullish(),
      country: z.string().nullish(),
      region: z.string().nullish(),
      timezone: z.string().nullish(),
    }).nullish(),
    external_web_access: z.boolean().optional(),
  });

  const ImageGenerationTool_schema = z.object({
    type: z.literal('image_generation'),
    /** Whether to generate a new image or edit an existing image. Default: auto. */
    action: z.enum(['generate', 'edit', 'auto']).or(z.string()).optional(),
    background: z.enum(['transparent', 'opaque', 'auto']).optional(), // defaults to 'auto'
    /**
     * Planning effort of the image model (gpt-image-2.6+), independent of quality. Defaults to 'high'. Overrides the outer reasoning.effort:
     * when omitted, an explicit reasoning.effort is passed as complexity, which gpt-image-2 and 2.5 reject at any value, 2.6 outside low|medium|high.
     */
    complexity: z.enum(['low', 'medium', 'high']).optional(),
    /**
     * Control how much effort the model will exert to match the style and features, especially facial features, of input images.
     * Only gpt-image-1 and gpt-image-1.5 accept it - gpt-image-2 and gpt-image-2.5 return 400 `invalid_input_fidelity_model`
     * (verified 2026-09-09, despite the docs saying "1.5 and later"). Defaults to 'low'.
     */
    input_fidelity: z.enum(['high', 'low']).optional(),
    input_image_mask: z.object({
      file_id: z.string().optional(), // File ID for the mask image
      image_url: z.string().optional(), // Base64-encoded mask image
    }).optional(),
    /** gpt-image family, relaxed with .or(z.string()) for forward-compat with new models. */
    model: OpenAIWire_API_Images_Generations.GptImageModels_schema.or(z.string()).optional(),
    /** Defaults to 'auto' */
    moderation: z.enum(['low', 'auto']).optional(),
    output_compression: z.number().min(0).max(100).int().optional(), // defaults to 100
    /** One of [png, webp, or jpeg]. Default: png. */
    output_format: z.enum(['png', 'webp', 'jpeg']).optional(),
    /** Number of partial images to generate in streaming mode, from 0 (default) to 3. */
    partial_images: z.number().int().min(0).max(3).optional(),
    /** Quality of the generated image. Defaults to 'auto' - which resolves to 'low' on simple prompts (verified 2026-09-09). 'xhigh'/'max' are gpt-image-2.5 and 2.6 only. */
    quality: z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'auto']).optional(),
    /** Default: auto */
    size: z.enum(['1024x1024', '1024x1536', '1536x1024', 'auto']).or(z.string()).optional(),
    // Not supported in the request, echoed by the API, but always 1
    // n: z.number().int().optional(),
  });

  // Code Interpreter tool - runs Python code in a sandboxed container
  const CodeInterpreterTool_schema = z.object({
    type: z.literal('code_interpreter'),
    container: z.union([
      z.string(), // explicit container ID
      z.object({
        type: z.literal('auto'),
        file_ids: z.array(z.string()).optional(), // uploaded file IDs to make available
        memory_limit: z.string().optional(), // e.g., "1g", "4g", "16g", "64g"
      }),
    ]).nullish(), // optional - if omitted, auto mode is used
  });

  // [xAI] X Search tool, as the response echoes it; the request side, with its options, is in xai.wiretypes
  const XSearchTool_schema = z.object({
    type: z.literal('x_search'),
  });

  // [OpenAI, 2026-12-11] hosted clock: required by, and only valid with, persistent reasoning; the API answers its calls
  const ClockTool_schema = z.object({
    type: z.literal('clock'),
  });

  // const FileSearchTool_schema = z.object({
  //   type: z.literal('file_search'),
  //   // OpenAI vector store feature - not implemented
  // });

  // const MCPTool_schema = z.object({
  //   type: z.literal('mcp'),
  //   // MCP (Model Context Protocol) tools - not implemented yet
  // });

  // Combined tools

  export type Tool = z.infer<typeof Tool_schema>;
  export const Tool_schema = z.union([
    // custom function tools
    CustomFunctionTool_schema,
    // CustomTool_schema,
    // hosted tools
    WebSearchTool_schema,
    ImageGenerationTool_schema,
    CodeInterpreterTool_schema,
    XSearchTool_schema, // [xAI]
    ClockTool_schema,
    // FileSearchTool_schema, // OpenAI vector store - not implemented
    // MCPTool_schema,
    // ComputerUseTool_schema,
    // LocalShellTool_schema,
  ]);

  export const ToolChoice_schema = z.union([
    z.literal('none'), // do not call any tool
    z.literal('auto'), // pick between generating a message or calling 1+ tools
    z.literal('required'), // must call 1+ tools
    z.object({ // function tool
      type: z.literal('function'),
      name: z.string(),
    }),
    z.object({ // custom tool
      type: z.literal('custom'),
      name: z.string(),
    }),
    z.object({ // hosted tool
      type: z.enum([
        // 'file_search',
        'web_search', 'web_search_preview', 'web_search_preview_2025_03_11',
        'image_generation',
        'code_interpreter',
        // 'computer_use_preview',
        // 'mcp',
        // 'local_shell' ?
      ]),
    }),
  ]);

}

export namespace OpenAIWire_API_Responses {

  /// Request

  export type Request = z.infer<typeof Request_schema>;
  export const Request_schema = z.object({

    // Model configuration
    model: z.string(),
    max_output_tokens: z.int().nullish(),
    temperature: z.number().min(0).nullish(), // [OpenAI] Defaults to 1, max: 2
    top_p: z.number().min(0).nullish(), // [OpenAI] Defaults to 1, max: 1

    // Input
    instructions: z.string().nullish(),
    input: z.array(OpenAIWire_Responses_Items.InputItem_schema),

    // Tools
    tools: z.array(OpenAIWire_Responses_Tools.Tool_schema).optional(),
    tool_choice: OpenAIWire_Responses_Tools.ToolChoice_schema.optional(),
    parallel_tool_calls: z.boolean().nullish(),

    // configure reasoning
    reasoning: z.object({
      context: z.enum(['auto', 'current_turn', 'all_turns']).nullish(), // [2026-02-24, OpenAI] how much prior reasoning the model consumes; 'all_turns' is gpt-5.4+ only (older models 400 with "Unsupported value")
      effort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).nullish(), // defaults to 'none' for GPT-5.2, 'medium' for older; [2026-07-09, OpenAI] 'max' added with GPT-5.6
      experimental: z.object({ // [2026-12-11, OpenAI] beta: persistent reasoning, a time budget in place of `effort` (sending both 400s); needs the `clock` tool
        persistent: z.object({ deadline: z.enum(['24h']) }),
      }).optional(),
      mode: z.enum(['standard', 'pro']).nullish(), // [2026-07-09, OpenAI] GPT-5.6+: 'pro' performs additional model work, billed at standard token rates; orthogonal to effort
      summary: z.enum(['auto', 'concise', 'detailed']).nullish(),
    }).nullish(),

    // configure text output
    text: z.object({
      format: z.union([
        z.object({ type: z.literal('text') }),
        z.object({
          type: z.literal('json_schema'),
          name: z.string(), // The name of the response format. Must be a-z, A-Z, 0-9, or contain underscores and dashes, with a maximum length of 64.
          description: z.string().optional(), // A description of what the response format is for, used by the model to determine how to respond in the format.
          schema: z.json(), // JSON Mode: schema (Responses)
          strict: z.boolean().nullish(), // only a subset of JSON Schema is supported when strict is true
        }),
        // z.object({ type: z.literal('json_object') }), // deprecated
      ]).optional(),
      verbosity: z.enum(['low', 'medium', 'high']).optional(), // GPT-5 verbosity control
    }).optional(),

    // State management (we won't use this for stateless)
    store: z.boolean().nullish(), // defaults to true(!)
    previous_response_id: z.string().nullish(),

    // API options
    stream: z.boolean().nullish(),
    background: z.boolean().nullish(),
    truncation: z.enum(['auto', 'disabled']).nullish(), // defaults to 'disabled' (over-window input fails); 'auto' drops items from the beginning, silently, and also cuts requests that fit (see LLM-openai-responses.md)
    include: z.array(z.enum([
      'web_search_call.action.sources', // get web search citations
      'code_interpreter_call.outputs', // get code execution logs and images
      'reasoning.encrypted_content', // get per-reasoning-item encrypted blob for stateless multi-turn continuity
      // 'file_search_call.results',
      // 'message.input_image.image_url',
      // 'computer_call_output.output.image_url',
    ])).optional(), // additional output to include in the response
    user: z.string().optional(), // stable identifier for your end-users
    service_tier: OpenAIWire_ServiceTier_schema.nullish(), // [2026-09-03]

    // Unused
    // metadata: z.record(z.string(), z.any()).optional(), // set of 16 key-value pairs that can be attached to an object
    // prompt: z.object({ // reference to a prompt template and its variables
    //   id: z.string(),
    //   version: z.string().optional(),
    //   variables: z.record(z.string(), z.any()).optional(),
    // }).optional(),
  });


  /// Response

  // the HTTP headers OpenAI copies into an in-band error object; any other shape is dropped, never a parse failure
  const _errorHeaders_schema = z.record(z.string(), z.unknown()).nullish().catch(undefined);


  export type Response = z.infer<typeof Response_schema>;
  const ResponseStrict_schema = z.object({
    object: z.literal('response')
      .or(z.literal('chat.completion')), // [LiteLLM, 2026-01-30] Accept 'chat.completion' for proxy compatibility (should be 'response')

    id: z.string(), // unique ID for this response
    created_at: z.number(), // unix timestamp (in seconds)
    status: z.enum(['completed', 'failed', 'in_progress', 'cancelled', 'queued', 'incomplete']),
    incomplete_details: z.object({
      reason: z.union([z.enum(['max_output_tokens']), z.string()]),
    }).nullish(), // why the response is incomplete
    error: z.object({ // every field tolerant: an odd value drops that field, never the vendor's error and the output beside it
      code: z.string().nullish().catch(undefined), // 'unknown' when the preceding 'error' event had none
      message: z.string().nullish().catch(undefined),
      type: z.string().nullish().catch(undefined), // e.g. 'invalid_request_error', 'tokens'
      param: z.string().nullish().catch(undefined),
      headers: _errorHeaders_schema, // rate limits: 'retry-after', 'retry-after-ms'
    }).nullish(), // (null)

    model: z.string(), // model used for the response

    // echo of requested tools but with all properties values - can be used by the parser to enrich hosted-tool messages
    // NOTE: .catch() gracefully degrades to undefined since this is a non-critical enrichment path
    tools: z.array(OpenAIWire_Responses_Tools.Tool_schema).nullish().catch((ctx) => { // [Responses-compatible relays, 2026-10] null
      console.warn('[DEV] AIX: OpenAI Responses: unable to parse echoed tools, ignoring:', { tools: ctx.value });
      return undefined;
    }),

    // [OpenAI, 2026-12] What the API took out of the request before the model saw it: reasoning items it will not reuse, each
    // with the reason. No opt-in: on every response, [] when nothing was removed, and filled only on the terminal event of a
    // stream. A diagnostic, so a shape we cannot read is dropped rather than failing the reply
    input_transformations: z.array(z.looseObject({
      type: z.string(), // 'reasoning'
      id: z.string().nullish(), // of the removed item
      action: z.string().nullish(), // 'removed'
      reason: z.string().nullish(), // 'prefix_mismatch' | 'model_mismatch' | 'end_user_mismatch' | 'organization_mismatch' | 'turn_boundary'
    })).nullish().catch((ctx) => {
      console.warn('[DEV] AIX: OpenAI Responses: unable to parse input_transformations, ignoring:', { input_transformations: ctx.value });
      return undefined;
    }),

    output: z.array(OpenAIWire_Responses_Items.OutputItemResilient_schema),

    usage: z.object({
      input_tokens: z.number(), // inclusive of cached and written tokens
      input_tokens_details: z.object({
        cached_tokens: z.number().optional(),
        cache_write_tokens: z.number().nullish(), // GPT-5.6+: written tokens (1.25x input; every cold prompt is written)
      }).optional(),
      output_tokens: z.number(),
      output_tokens_details: z.object({
        reasoning_tokens: z.number().optional(),
      }).optional(),
      total_tokens: z.number(),
      // [xAI] exact charge (1 tick = 1e-10 USD) and per-tool call counts
      cost_in_usd_ticks: z.number().nullish(),
      server_side_tool_usage_details: z.object({
        web_search_calls: z.number().nullish(),
        x_search_calls: z.number().nullish(),
      }).nullish(),
    }).nullish(),

    service_tier: OpenAIWire_ServiceTier_schema.nullish(), // the tier served ('default' on a downgrade); on streams already on 'response.created'
    // [OpenAI] per-tool usage outside `usage`: web search calls bill per call; image_gen has its own token split (not priced yet)
    tool_usage: z.object({
      web_search: z.object({
        num_requests: z.number().nullish(), // counts 'search' actions only (open_page is free)
      }).nullish(),
    }).nullish(),

    // Echo State management & API options (with defaults)
    background: z.boolean().optional(), // (false)
    store: z.boolean() // (true)
      .nullish(), // [Responses-compatible relays] null

    // NOTE: the following fields seem an exact echo of what's in the request - let's ignore these for now
    // instructions: z.string().nullable(), // null
    // max_output_tokens: z.number(),
    // max_tool_calls: z.number().nullable(), // null
    // metadata: ... (optional)
    // parallel_tool_calls: z.boolean(), // true
    // previous_response_id: z.string().nullable(), // null
    // prompt_cache_key: z.string().nullable(), // (optional)
    // prompt: ... // (optional)
    // reasoning: ... // { ... }
    // service_tier: ... // 'auto'
    // temperature: ... // 1
    // text: ... // { .. }
    // tool_choice: ... // 'auto'
    // top_logprobs: ... // 0
    // top_p: ... // 1
    // truncation: ... // 'disabled'
    // user: ... // null

  });

  // [Responses-compatible relays] omit these fields, and none is required downstream
  export const Response_schema = ResponseStrict_schema.partial({ object: true, id: true, created_at: true, model: true });


  // Response - Streaming Events

  const _BaseEvent_schema = z.object({
    // [LiteLLM, 2026-01-29] Made optional to support proxies that don't pass through sequence numbers
    // The parser will validate monotonicity once the first valid sequence_number is seen
    sequence_number: z.number().optional(),
  });

  // Streaming > Response lifecycle

  const ResponseCreatedEvent_schema = _BaseEvent_schema.extend({
    type: z.literal('response.created'),
    response: Response_schema,
  });

  const ResponseInProgress_schema = _BaseEvent_schema.extend({
    type: z.literal('response.in_progress'),
    response: Response_schema,
  });

  const ResponseCompletedEvent_schema = _BaseEvent_schema.extend({
    type: z.literal('response.completed'),
    response: Response_schema,
  });

  // finishes as failed
  const ResponseFailedEvent_schema = _BaseEvent_schema.extend({
    type: z.literal('response.failed'),
    response: Response_schema.extend({ output: Response_schema.shape.output.default([]) }), // [Responses-compatible relays] can lack output; a completed one without it still fails
  });

  // finishes as incomplete
  const ResponseIncompleteEvent_schema = _BaseEvent_schema.extend({
    type: z.literal('response.incomplete'),
    response: Response_schema,
  });

  // Streaming > Output item

  const _OutputItemEvent_schema = _BaseEvent_schema.extend({
    output_index: z.number(), // identifies the output item in the response
  });

  const OutputItemAddedEvent_schema = _OutputItemEvent_schema.extend({
    type: z.literal('response.output_item.added'),
    item: OpenAIWire_Responses_Items.OutputItemResilient_schema,
  });

  const OutputItemDoneEvent_schema = _OutputItemEvent_schema.extend({
    type: z.literal('response.output_item.done'),
    item: OpenAIWire_Responses_Items.OutputItemResilient_schema,
  });

  const _OutputIndexedEvent_schema = _OutputItemEvent_schema.extend({
    item_id: z.string(), // items[output_index].id
  });

  // Streaming > Output Item > Content Part

  const _PartIndexedEvent_schema = _OutputIndexedEvent_schema.extend({
    content_index: z.number(), // identifies the content part in the output item

    // [Responses-compatible relays] absent on the content part events, where it is not read
    item_id: z.string().optional(),
  });

  const ContentPartAddedEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.literal('response.content_part.added'),
    part: OpenAIWire_Responses_Items._ContentItem_Parts_schema,
  });

  const ContentPartDoneEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.literal('response.content_part.done'),
    part: OpenAIWire_Responses_Items._ContentItem_Parts_schema,
  });

  const OutputTextDeltaEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.literal('response.output_text.delta'),
    delta: z.string(),
  });

  const OutputTextDoneEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.literal('response.output_text.done'),
    text: z.string(),

    // [Responses-compatible relays] absent here, sent on the deltas
    content_index: z.number().optional(),
  });

  const OutputTextAnnotationAddedEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.enum([
      'response.output_text.annotation.added', // from unsing web_search_call, and in the spec now
      'response.output_text_annotation.added', // OLDER/BUGGED spec - bug report here: https://github.com/openai/openai-node/issues/1515
    ]),
    annotation_index: z.number(),
    annotation: z.any(), // TODO will spec later
  });

  const OutputReasoningTextDeltaEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.literal('response.reasoning_text.delta'),
    delta: z.any(), // will spec later - seems { text: string } from the spec? smells
  });

  const OutputReasoningTextDoneEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.literal('response.reasoning_text.done'),
    text: z.string(), // finalized reasoning text
  });

  const OutputRefusalDeltaEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.literal('response.refusal.delta'),
    delta: z.string(),
  });

  const OutputRefusalDoneEvent_schema = _PartIndexedEvent_schema.extend({
    type: z.literal('response.refusal.done'),
    refusal: z.string(),
  });

  // Streaming > Output Item > Reasoning Summary

  const _SummaryIndexedEvent_schema = _OutputIndexedEvent_schema.extend({
    summary_index: z.number(), // identifies the reasoning summary in the output item
  });

  const OutputReasoningSummaryPartAddedEvent_schema = _SummaryIndexedEvent_schema.extend({
    type: z.literal('response.reasoning_summary_part.added'),
    part: OpenAIWire_Responses_Items.ReasoningItem_SummaryTextPart_schema,
  });

  const OutputReasoningSummaryPartDoneEvent_schema = _SummaryIndexedEvent_schema.extend({
    type: z.literal('response.reasoning_summary_part.done'),
    part: OpenAIWire_Responses_Items.ReasoningItem_SummaryTextPart_schema,
  });

  const OutputReasoningSummaryTextDeltaEvent_schema = _SummaryIndexedEvent_schema.extend({
    type: z.literal('response.reasoning_summary_text.delta'),
    delta: z.string(),
  });

  const OutputReasoningSummaryTextDoneEvent_schema = _SummaryIndexedEvent_schema.extend({
    type: z.literal('response.reasoning_summary_text.done'),
    text: z.string(), // final summary text
  });

  // Streaming > Output Item: Function Call Arguments

  const FunctionCallArgumentsDeltaEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.function_call_arguments.delta'),
    delta: z.string(),
  });

  const FunctionCallArgumentsDoneEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.function_call_arguments.done'),
    arguments: z.string(), // JSON string of the arguments to pass to the function
  });


  // Streaming > Tool invoke > Host File search events (OpenAI vector store - not implemented)

  // const OutputFileSearchCallInProgressEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.file_search_call.in_progress'),
  // });

  // const OutputFileSearchCallSearchingEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.file_search_call.searching'),
  // });

  // const OutputFileSearchCallCompletedEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.file_search_call.completed'),
  // });

  // Streaming > Output Item: Host Web Search Call

  const OutputWebSearchCallInProgress_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.web_search_call.in_progress'),
  });

  const OutputWebSearchCallSearching_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.web_search_call.searching'),
  });

  const OutputWebSearchCallCompleted_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.web_search_call.completed'),
  });

  // Streaming > Tool invoke > Host Image generation events

  const OutputImageGenerationCallInProgressEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.image_generation_call.in_progress'),
  });

  const OutputImageGenerationCallGeneratingEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.image_generation_call.generating'),
  });

  const OutputImageGenerationCallPartialImageEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.image_generation_call.partial_image'),
    partial_image_b64: z.string(), // base64 partial image
    partial_image_index: z.number(), // 0-based index
    // NOTE: observed on the wire (not in the OpenAI docs, but consistently echoed), but not used/useful yet.
    //       these carry the RESOLVED values even when the request used 'auto' (e.g. size:"auto" -> "1536x1024").
    // output_format: z.enum(['png', 'jpeg', 'webp']).or(z.string()).optional(),
    // background: z.enum(['transparent', 'opaque', 'auto']).or(z.string()).optional(),
    // quality: z.enum(['low', 'medium', 'high', 'auto']).or(z.string()).optional(),
    // size: z.enum(['1024x1024', '1024x1536', '1536x1024', 'auto']).or(z.string()).optional(),
  });

  const OutputImageGenerationCallCompletedEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.image_generation_call.completed'),
  });

  // Streaming > Tool invoke > Host MCP events (basic implementation)

  // const OutputMCPCallInProgressEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.mcp_call.in_progress'),
  // });

  // const OutputMCPCallCompletedEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.mcp_call.completed'),
  // });

  // const OutputMCPCallFailedEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.mcp_call.failed'),
  // });

  // const OutputMCPCallArgumentsDeltaEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.mcp_call_arguments.delta'),
  //   delta: z.string(),
  // });

  // const OutputMCPCallArgumentsDoneEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.mcp_call_arguments.done'),
  //   arguments: z.string(),
  // });

  // const OutputMCPListToolsInProgressEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.mcp_list_tools.in_progress'),
  // });

  // const OutputMCPListToolsCompletedEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.mcp_list_tools.completed'),
  // });

  // const OutputMCPListToolsFailedEvent_schema = _OutputIndexedEvent_schema.extend({
  //   type: z.literal('response.mcp_list_tools.failed'),
  // });

  // Streaming > Tool invoke > Host Code interpreter events (xAI/OpenAI)

  const OutputCodeInterpreterCallInProgressEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.code_interpreter_call.in_progress'),
  });

  const OutputCodeInterpreterCallInterpretingEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.code_interpreter_call.interpreting'),
  });

  const OutputCodeInterpreterCallCompletedEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.code_interpreter_call.completed'),
  });

  const OutputCodeInterpreterCallCodeDeltaEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.code_interpreter_call_code.delta'),
    delta: z.string(), // partial code snippet being streamed
  });

  const OutputCodeInterpreterCallCodeDoneEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.code_interpreter_call_code.done'),
    code: z.string(), // final code snippet
  });

  // Streaming > Output Item: Host Custom Tool Call Input (plain text input)

  const OutputCustomToolCallInputDeltaEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.custom_tool_call_input.delta'),
    delta: z.string(), // incremental input data
  });

  const OutputCustomToolCallInputDoneEvent_schema = _OutputIndexedEvent_schema.extend({
    type: z.literal('response.custom_tool_call_input.done'),
    input: z.string(), // complete input data
  });

  // Streaming > Control? > Response queued

  const ResponseQueuedEvent_schema = _BaseEvent_schema.extend({
    type: z.literal('response.queued'),
    response: Response_schema,
  });

  // [XAI] Streaming: TBA: https://docs.x.ai/docs/guides/tools/overview#tool-call-function-names-vs-usage-categories

  // Keepalive event - [OpenAI, 2025-01-13] sent periodically to keep the connection alive
  const KeepaliveEvent_schema = _BaseEvent_schema.extend({
    type: z.literal('keepalive'),
  });

  // Error event
  const ErrorEvent_schema = _BaseEvent_schema.extend({
    type: z.literal('error'),

    // error as per the docs
    code: z.number().or(z.string()).nullish(),
    message: z.string().nullish(),
    param: z.string().nullish(),

    // error received sometimes:
    error: z.object({
      type: z.union([z.enum(['invalid_request_error']), z.string()]).nullish(),
      message: z.string().nullish(),
      code: z.number().or(z.string()).nullish(),
      param: z.string().nullish(),
      headers: _errorHeaders_schema,
    }).nullish(),
  });

  // Combined streaming event
  export type StreamingEvent = z.infer<typeof StreamingEvent_schema>;
  export const StreamingEvent_schema = z.discriminatedUnion('type', [
    // Core lifecycle events
    ResponseCreatedEvent_schema,
    ResponseInProgress_schema,
    ResponseCompletedEvent_schema,
    ResponseFailedEvent_schema,
    ResponseIncompleteEvent_schema,
    ResponseQueuedEvent_schema,

    // Output item events
    OutputItemAddedEvent_schema,
    OutputItemDoneEvent_schema,

    // Content part events
    ContentPartAddedEvent_schema,
    ContentPartDoneEvent_schema,
    OutputTextDeltaEvent_schema,
    OutputTextDoneEvent_schema,
    OutputTextAnnotationAddedEvent_schema,
    OutputReasoningTextDeltaEvent_schema,
    OutputReasoningTextDoneEvent_schema,
    OutputRefusalDeltaEvent_schema,
    OutputRefusalDoneEvent_schema,

    // Reasoning events
    OutputReasoningSummaryPartAddedEvent_schema,
    OutputReasoningSummaryPartDoneEvent_schema,
    OutputReasoningSummaryTextDeltaEvent_schema,
    OutputReasoningSummaryTextDoneEvent_schema,

    // Tool invoke > Function call events
    FunctionCallArgumentsDeltaEvent_schema,
    FunctionCallArgumentsDoneEvent_schema,

    // Host Tool invoke > File Search events
    // OutputFileSearchCallInProgressEvent_schema, // OpenAI vector store - not implemented
    // OutputFileSearchCallSearchingEvent_schema, // OpenAI vector store - not implemented
    // OutputFileSearchCallCompletedEvent_schema, // OpenAI vector store - not implemented

    // Host Tool invoke > Web search events
    OutputWebSearchCallInProgress_schema,
    OutputWebSearchCallSearching_schema,
    OutputWebSearchCallCompleted_schema,

    // Host Tool invoke > Image generation events
    OutputImageGenerationCallInProgressEvent_schema,
    OutputImageGenerationCallGeneratingEvent_schema,
    OutputImageGenerationCallPartialImageEvent_schema,
    OutputImageGenerationCallCompletedEvent_schema,

    // Host Tool invoke > MCP events
    // OutputMCPCallArgumentsDeltaEvent_schema,
    // OutputMCPCallArgumentsDoneEvent_schema,
    // OutputMCPCallInProgressEvent_schema,
    // OutputMCPCallCompletedEvent_schema,
    // OutputMCPCallFailedEvent_schema,
    // OutputMCPListToolsInProgressEvent_schema,
    // OutputMCPListToolsCompletedEvent_schema,
    // OutputMCPListToolsFailedEvent_schema,

    // Host Tool invoke > Code Interpreter events (xAI/OpenAI)
    OutputCodeInterpreterCallInProgressEvent_schema,
    OutputCodeInterpreterCallInterpretingEvent_schema,
    OutputCodeInterpreterCallCompletedEvent_schema,
    OutputCodeInterpreterCallCodeDeltaEvent_schema,
    OutputCodeInterpreterCallCodeDoneEvent_schema,

    // Host Tool invoke > Custom Tool Call events (xAI x_search uses this)
    OutputCustomToolCallInputDeltaEvent_schema,
    OutputCustomToolCallInputDoneEvent_schema,

    // Error events
    ErrorEvent_schema,

    // Keepalive events
    KeepaliveEvent_schema,
  ]);

}
