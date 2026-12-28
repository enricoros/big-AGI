import * as z from 'zod/v4';

// Used to align Particles to the Typescript definitions from the frontend-side, on 'chat.fragments.ts'
import type { DMessageFragmentVendorStateKnown, DMessageToolResponsePart } from '~/common/stores/chat/chat.fragments';
import type { DMessageGenerator } from '~/common/stores/chat/chat.message';

import type { DAixIssue } from '../../shared/aix.issues';

import { anthropicAccessSchema } from '~/modules/llms/server/anthropic/anthropic.access';
import { bedrockAccessSchema } from '~/modules/llms/server/bedrock/bedrock.access';
import { geminiAccessSchema } from '~/modules/llms/server/gemini/gemini.access';
import { UpstreamResourceId_schema } from '~/modules/llms/server/llm.server.types';
import { ollamaAccessSchema } from '~/modules/llms/server/ollama/ollama.access';
import { openAIAccessSchema } from '~/modules/llms/server/openai/openai.access';

import { OrtMaxToolCalls_schema, OrtWebFetchTool_schema, OrtWebSearchTool, OrtWebSearchTool_schema } from './aix.wiretypes.openrouter';


//
// Design notes:
// - [Client -> AIX API calls] This encodes the structure sent to the AIX server API calls
// - Parts: mirror the Typescript definitions from the frontend-side, on 'chat.fragments.ts'
//


// Export types
export type AixParts_DocPart = z.infer<typeof AixWire_Parts.DocPart_schema>;
export type AixParts_InlineAudioPart = z.infer<typeof AixWire_Parts.InlineAudioPart_schema>;
export type AixParts_InlineImagePart = z.infer<typeof AixWire_Parts.InlineImagePart_schema>;
export type AixParts_MediaUrlPart = z.infer<typeof AixWire_Parts.MediaUrlPart_schema>;
export type AixParts_ModelAuxPart = z.infer<typeof AixWire_Parts.ModelAuxPart_schema>;
export type AixParts_MetaCacheControl = z.infer<typeof AixWire_Parts.MetaCacheControl_schema>;
export type AixParts_MetaInReferenceToPart = z.infer<typeof AixWire_Parts.MetaInReferenceToPart_schema>;

export type AixMessages_SystemMessage = z.infer<typeof AixWire_Content.SystemInstruction_schema>;
export type AixMessages_ModelMessage = z.infer<typeof AixWire_Content.ModelMessage_schema>;
export type AixMessages_UserMessage = z.infer<typeof AixWire_Content.UserMessage_schema>;
export type AixMessages_ChatMessage = z.infer<typeof AixWire_Content.ChatMessage_schema>;

export type AixTools_ToolDefinition = z.infer<typeof AixWire_Tooling.Tool_schema>;
export type AixTools_FunctionCallDefinition = Extract<z.infer<typeof AixWire_Tooling.Tool_schema>, { type: 'function_call' }>;
export type AixTools_ToolsPolicy = z.infer<typeof AixWire_Tooling.ToolsPolicy_schema>;

export type AixAPI_Access = z.infer<typeof AixWire_API.Access_schema>;
export type AixAPI_Context_ChatGenerate = z.infer<typeof AixWire_API.ContextChatGenerate_schema>;
export type AixAPI_Model = z.infer<typeof AixWire_API.Model_schema>;
export type AixAPI_ResumeHandle = z.infer<typeof AixWire_API.UpstreamHandle_schema>;
export type AixAPI_ConnectionOptions_ChatGenerate = z.infer<typeof AixWire_API.ConnectionOptionsChatGenerate_schema>;
export type AixAPIChatGenerate_Request = z.infer<typeof AixWire_API_ChatContentGenerate.Request_schema>;


/// Input Types to AIX

export namespace OpenAPI_Schema {

  /**
   * The zod definition of an "OpenAPI 3.0.3" "Schema Object".
   * https://spec.openapis.org/oas/v3.0.3#schema-object
   *
   * 1. this is an OpenAPI Schema Object, and not a standard JSON Schema, which is
   *    ("application/schema+json", a JSON object that describes the structure of JSON data).
   * 2. this is actually a subset of the OpenAPI Schema Object, as we only need a subset
   *    of the properties for our function calling use case.
   */
  export const Object_schema = z.object({
    // allowed data types - https://ai.google.dev/api/rest/v1beta/cachedContents#Type
    type: z.enum(['string', 'number', 'integer', 'boolean', 'array', 'object']),

    // (recommended) brief description of the parameter - can contain examples - can be markdown
    description: z.string().optional(),

    // the value may be null
    nullable: z.boolean().optional(),

    // [string] possible values
    enum: z.array(z.any()).optional(),

    // [number] float, double - [integer]: int32, int64
    format: z.string().optional(),

    // [object] properties (recursively)
    properties: z.record(z.string(), z.any() /* could refer to self using z.lazy().... */).optional(),
    // [object] required properties
    required: z.array(z.string()).optional(),

    // [array] schema of the items
    items: z.any().optional(), // could refer to self using z.lazy()....

    // ignore but possibly useful properties..
    // minimum: z.number().optional(),
    // maximum: z.number().optional(),
    // minLength: z.number().int().nonnegative().optional(),
    // maxLength: z.number().int().nonnegative().optional(),
    // pattern: z.string().optional(),
    // default: z.any().optional(),
    // additionalProperties: z.union([z.boolean(), jsonSchema]).optional(),
  });

}


export namespace AixWire_Vendors {

  /**
   * Responses-API dialect vendors: the OpenAI Responses wire format is shared by these, but each keeps its OWN `_vnd`
   * namespace for continuity state (encrypted reasoning blobs, server-side item ids, message phase) - the blobs are
   * vendor-server-private and must round-trip back to the SAME vendor only (OpenAI 404s "Item with id rs_... not
   * found", Meta 400s "not found or has expired"). The parser is tagged with the dialect, the adapter reads its own key.
   * Adding one: append here, add the key in `AixWire_Parts._vnd` and in `DMessageFragmentVendorState` (chat.fragments.ts),
   * then map the transport dialect to it in openai.responsesCreate.ts (`_RSP_DIALECT_QUIRKS`).
   */
  export const RSP_VENDORS = ['metaai', 'openai', 'sakanaai', 'xai'] as const satisfies (keyof DMessageFragmentVendorStateKnown)[];
  export type RspVendor = typeof RSP_VENDORS[number];
  export function isRspVendor(vendor: string): vendor is RspVendor {
    return (RSP_VENDORS as readonly string[]).includes(vendor);
  }

  /** One Responses-dialect namespace - the same shape for every RspVendor */
  const _RspVndState_schema = z.object({
    // reasoning item continuity handle: mirrors the source output item ({ id, encrypted_content }); parallels
    // _vnd Anthropic's { container: { id, expiresAt } } pattern
    reasoningItem: z.object({
      id: z.string().optional(),               // rs_... - item id
      encryptedContent: z.string().optional(), // blob returned when include:['reasoning.encrypted_content']
    }).optional(),
    // message phase (on text parts): gpt-5.4+ and Muse Spark tag assistant messages 'commentary' | 'final_answer';
    // resent on replay (dropping it degrades performance per OpenAI docs)
    phase: z.enum(['commentary', 'final_answer']).optional(),
  });

  /**
   * Every namespace is optional and any subset may be present (a fragment normally carries one vendor's state).
   * NOTE: not a z.record / z.partialRecord over the enum: in zod 4 an enum-keyed record rejects every key outside the
   * enum (`invalid_key`, verified 4.4.3), so it can neither sit next to `gemini` nor tolerate state from a vendor this
   * build does not know. A z.object strips unknown keys instead - dropped, not fatal.
   */
  export const VndState_schema = z.object({
    gemini: z.object({
      thoughtSignature: z.string().optional(),
    }).optional(),
    // one optional key per Responses dialect - `satisfies` keeps this list in lockstep with RSP_VENDORS
    ...({
      metaai: _RspVndState_schema.optional(),
      openai: _RspVndState_schema.optional(),
      sakanaai: _RspVndState_schema.optional(),
      xai: _RspVndState_schema.optional(),
    } satisfies Record<RspVendor, z.ZodOptional<typeof _RspVndState_schema>>),
  });

}


export namespace AixWire_Parts {

  /** Parts that come from the model shall inherit this, so they can echo-back vendor data */
  const _BasePart_schema = z.object({

    /** DMessageFragment.vendorState <- model-generated, vendor-specific opaque state (protocol continuity, not content) */
    _vnd: AixWire_Vendors.VndState_schema.optional(),

  });


  // User Input Parts

  export const TextPart_schema = _BasePart_schema.extend({
    pt: z.literal('text'),
    text: z.string(),
  });

  export const InlineAudioPart_schema = _BasePart_schema.extend({
    pt: z.literal('inline_audio'),
    /**
     * Minimal audio format support for browser compatibility:
     * - audio/wav: Most compatible, converted from Gemini PCM
     * - audio/mp3: Widely supported, efficient
     * - audio/ogg: Open format, good compression
     */
    mimeType: z.enum(['audio/wav', 'audio/mp3']), // was (['audio/wav', 'audio/mp3', 'audio/aiff', 'audio/aac', 'audio/ogg', 'audio/flac'])
    base64: z.string(),
    // sampleRate: z.number().optional(), // for PCM formats
    // channels: z.number().optional(),   // for PCM formats
    // durationMs: z.number().optional(),
  });

  // NOTE: different from DMessageImageRefPart, in that the image data is inlined rather than being referred to
  export const InlineImagePart_schema = _BasePart_schema.extend({
    pt: z.literal('inline_image'),
    /**
     * The MIME type of the image.
     * Only using the types supported by all, while the following are supported only by a subset:
     * - image/gif: Anthropic, OpenAI
     * - image/heic, image/heif: Gemini
     */
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']), // keep in sync with AIX_WIRE_IMAGE_MIMETYPES
    base64: z.string(),
  });

  // The reason of existence of a doc part, is to be encoded differently depending on
  // the target llm (e.g. xml for anthropic, markdown titled block for others, ...)
  export const DocPart_schema = z.object({
    pt: z.literal('doc'),

    // Doc Type, not to be confused the underlying data type
    // TODO: have more precise types here, probably all VND.AGI.* ?
    vdt: z.enum([
      'application/vnd.agi.code',
      'application/vnd.agi.ocr',
      'text/plain',
    ]),

    // identifier of the document, to be known to the model, as unique as possible, for the purpose of versioning
    ref: z.string(),

    // optional title of the document
    l1Title: z.string().optional(),

    // version of the document - optional because it's not guaranteed, but strongly suggested
    version: z.number().optional(),

    // inlined for now as it's only used here; in the TypeScript definition this is DMessageDataInline
    data: z.object({
      idt: z.literal('text'),
      text: z.string(),
      mimeType: z.string().optional(), // underlying data type (e.g. text/plain, or blank)
    }),

    // meta: ignored...
  });

  /**
   * URL-referenced media (user-only part): a public URL the provider fetches server-side - never
   * downloaded or inlined by us (e.g. YouTube or direct .mp4 for Gemini video understanding).
   * Dialects without native support lower this to text via `approxMediaUrlPart_To_String`.
   */
  export const MediaUrlPart_schema = z.object({
    pt: z.literal('media_url'),
    mediaKind: z.literal('video'), // future: 'audio'
    url: z.string(),
    mimeType: z.string().optional(), // for direct media URLs; absent for YouTube
    // FUTURE (no producer yet - enable with the trim/sampling UI; the Gemini lowering maps these to videoMetadata):
    // clipStartSec: z.number().optional(), // -> videoMetadata.startOffset '<n>s' (verified: bills only the slice)
    // clipEndSec: z.number().optional(),   // -> videoMetadata.endOffset '<n>s'
    // fps: z.number().optional(),          // -> videoMetadata.fps (default: 1)
  });

  // Tool Call

  const _FunctionCallInvocation_schema = z.object({
    type: z.literal('function_call'),
    name: z.string(), // function name
    args: z.string(), //.nullable(), // 2024-11-03: disabled .nullable(), as we'll use '' for no args (which some APIs weirdly don't support so we'll mock downstream as '{}')
    // _description: z.string().optional(),
    // _args_schema: z.object({}).optional(),
  });

  const _CodeExecutionInvocation_schema = z.object({
    type: z.literal('code_execution'),
    variant: z.enum(['gemini_auto_inline', 'code_interpreter']).optional(),
    language: z.string().optional(),
    code: z.string(),
  });

  export const ToolInvocationPart_schema = _BasePart_schema.extend({
    pt: z.literal('tool_invocation'),
    id: z.string(),
    invocation: z.discriminatedUnion('type', [
      _FunctionCallInvocation_schema,
      _CodeExecutionInvocation_schema,
    ]),
  });

  // Tool Response

  const _FunctionCallResponse_schema = z.object({
    type: z.literal('function_call'),
    result: z.string(),
    /**
     * Function name of the response
     * - for Gemini this must match the _FunctionCallDeclaration.name
     * - other APIs usually match the id (of the parent ToolResponsePart) to the ID of the call
     */
    name: z.string(),
  });

  const _CodeExecutionResponse_schema = z.object({
    type: z.literal('code_execution'),
    result: z.string(),
    // _variant: z.literal('gemini_auto_inline').optional(),
  });

  export const ToolResponsePart_schema = _BasePart_schema.extend({
    pt: z.literal('tool_response'),
    id: z.string(),
    response: z.discriminatedUnion('type', [
      _FunctionCallResponse_schema,
      _CodeExecutionResponse_schema,
    ]),
    error: z.string().or(z.boolean()).optional(),
    // _environment: z.enum(['upstream', 'server', 'client']).optional(),
  });

  // Model Auxiliary Part (for thinking blocks)

  // Inherits _BasePart_schema so vendor-opaque protocol state (e.g. OpenAI Responses encrypted_content,
  // future Anthropic/Gemini continuity handles) can ride on the ma part via _vnd, instead of adding
  // more vendor-specific top-level fields alongside the existing Anthropic textSignature/redactedData.
  export const ModelAuxPart_schema = _BasePart_schema.extend({
    pt: z.literal('ma'),
    aType: z.literal('reasoning'),
    aText: z.string(),
    textSignature: z.string().optional(),
    redactedData: z.array(z.string()).optional(),
  });

  // Metas

  export const MetaCacheControl_schema = z.object({
    pt: z.literal('meta_cache_control'),
    control: z.literal('anthropic-ephemeral'),
  });

  export const MetaInReferenceToPart_schema = z.object({
    pt: z.literal('meta_in_reference_to'),
    referTo: z.array(z.object({
      mrt: z.literal('dmsg'),
      mText: z.string(),
      mRole: z.string(),
    })),
  });

}

export namespace AixWire_Content {

  /// System Message

  export const SystemInstruction_schema = z.object({
    parts: z.array(z.discriminatedUnion('pt', [
      AixWire_Parts.TextPart_schema,
      AixWire_Parts.DocPart_schema, // Jan 10, 2025: added support for Docs in AIX system
      AixWire_Parts.InlineImagePart_schema, // Sept 12, 2025: added support for Inline Images in AIX system
      AixWire_Parts.MetaCacheControl_schema,
    ])),
  });

  /// Chat Message

  export const UserMessage_schema = z.object({
    role: z.literal('user'),
    parts: z.array(z.discriminatedUnion('pt', [
      AixWire_Parts.TextPart_schema,
      // AixWire_Parts.InlineAudioPart_schema,
      AixWire_Parts.InlineImagePart_schema,
      AixWire_Parts.DocPart_schema,
      AixWire_Parts.MediaUrlPart_schema, // Aug 14, 2026: URL-referenced video input (user-only)
      AixWire_Parts.MetaCacheControl_schema,
      AixWire_Parts.MetaInReferenceToPart_schema,
    ])),
  });

  export const ModelMessage_schema = z.object({
    role: z.literal('model'),
    parts: z.array(z.discriminatedUnion('pt', [
      AixWire_Parts.TextPart_schema,
      AixWire_Parts.InlineAudioPart_schema,
      AixWire_Parts.InlineImagePart_schema,
      AixWire_Parts.ToolInvocationPart_schema,
      AixWire_Parts.ToolResponsePart_schema,
      AixWire_Parts.ModelAuxPart_schema,
      AixWire_Parts.MetaCacheControl_schema,
    ])),
  });

  export const ChatMessage_schema = z.discriminatedUnion('role', [
    UserMessage_schema,
    ModelMessage_schema,
  ]);

}

export namespace AixWire_Tooling {

  /// Function Call Tool Definition

  const _FunctionCallDeclaration_schema = z.object({
    /**
     * The name of the function to call. Up to 64 characters long, and can only contain letters, numbers, underscores, and hyphens.
     */
    name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, {
      message: 'Function name must be 1-64 characters long and contain only letters, numbers, underscores, and hyphens',
    }),
    /**
     * 3-4 sentences. Detailed description of what the tool does, when it should be used (and when not), what each parameter means, caveats and limitations.
     * - Good: "Retrieves the current stock price for a given ticker symbol. The ticker symbol must be a valid symbol for a publicly traded company on a major US stock exchange like NYSE or NASDAQ. The tool will return the latest trade price in USD. It should be used when the user asks about the current or most recent price of a specific stock. It will not provide any other information about the stock or company."
     * - Poor: "Gets the stock price for a ticker."
     */
    description: z.string(),
    /**
     *  A JSON Schema object defining the expected parameters for the function call.
     *  - Optional. If not provided, it means the Function Tool does not require any input and will be invoked without any arguments.
     *  (OpenAI + Google: parameters, Anthropic: input_schema)
     */
    input_schema: z.object({
      // type: z.literal('object'), // Note: every protocol adapter adds this in the structure, here's we're just opting to not add it
      properties: z.record(z.string(), OpenAPI_Schema.Object_schema),
      required: z.array(z.string()).optional(),
    }).optional(),

    /**
     * WARNING: Anthropic-ONLY for now - support for "Programmatic Tool Calling" - 2 new fields:
     * - allowed_callers: which contexts can invoke this tool, where 'direct' is the model itself, and 'code_execution' is when invoked from a container, and even both
     * - input_examples: array of example input objects that demonstrate format conventions, nested object population, etc.
     */
    allowed_callers: z.array(z.enum(['direct', 'code_execution'])).optional(),
    input_examples: z.array(z.record(z.string(), z.any())).optional(),
  });

  const _FunctionCallTool_schema = z.object({
    type: z.literal('function_call'),
    function_call: _FunctionCallDeclaration_schema,
    // domain: z.enum(['server', 'client']).optional(),
  });

  /// Code Execution Tool

  const _CodeExecutionTool_schema = z.object({
    type: z.literal('code_execution'),
    /**
     * For now we are supporting a single provider:
     * - gemini_auto_inline: Google Gemini, auto-invoked, and inline (runs the code and goes back to the model to continue the generation)
     */
    variant: z.enum(['gemini_auto_inline', 'code_interpreter']),
  });

  /// Tool Definition

  /**
   * Describe 'Tools' available to the model.
   *   API for developers, this data does not get stored[1].
   *   Tools are items that require an input description and will produce an output.
   *
   * __Function Call Tools__
   * The model decides to invoke a function creates a JSON object to fill-in the
   * arguments of the function according to a developer-provided schema.
   * - [1] Note that the schema could be stored to the data as rest as part
   *       of DMessageToolCallPart messages.
   *
   * __Code Execution Tools__
   * Models of the Gemini family will emit a code execution Tool Call, then execute
   * the code into a sandboxed code interpreter, then emit a Tool Response with the
   * generated code and then resume execution of the code, inline.
   *
   * @example
   * [
   *  { type: 'function_call', function_call: { name: 'get_stock_price', description: 'Retrieves the current stock price for a given ticker symbol.', input_schema: { type: 'object', properties: { ticker: { type: 'string', description: 'The ticker symbol of the stock to get the price for.' } }, required: ['ticker'] } } },
   *  { type: 'code_execution', provider: 'gemini' },
   * ]
   * */
  export const Tool_schema = z.discriminatedUnion('type', [
    _FunctionCallTool_schema,
    _CodeExecutionTool_schema,
  ]);

  /// Tools Policy

  /**
   * Policy for tools that the model can use:
   * - auto: can use a tool or not (default, same as not specifying a policy)
   * - any: MUST use one tool at least - DEPRECATED, see below
   * - function_call: MUST use a specific Function Tool [DISABLED 2026-07-17 - see below]
   * - none: same as not giving the model any tool [REMOVED - just give no tools]
   *
   * @deprecated forced tool use is a thing of the past: Claude Fable/Mythos 5.x reject it with a 400 ('tool_choice ...
   * not supported for this model'), and so do Meta AI and thinking-mode Kimi. Adapters send 'auto' + a system steering hint
   * where the vendor rejects or mishandles it: Anthropic (per model), OpenRouter, Mistral, Moonshot (thinking on, except K3)
   * and Meta AI. New code should use 'auto' (or no policy) and instruct the model to call the tool in the prompt instead.
   *
   * 2026-07-17: 'function_call' (forced NAMED tool) commented out AIX-wide: Moonshot also 400s it on
   * all thinking-mode requests ("tool_choice 'specified' is incompatible with thinking enabled" - K3
   * always), modern models don't need it, and with a single tool 'any' is equivalent. 'any' is kept.
   */
  export const ToolsPolicy_schema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('auto') }),
    // @deprecated - prefer 'auto' + prompt steering
    z.object({ type: z.literal('any') /*, parallel: z.boolean()*/ }),
    // z.object({ type: z.literal('function_call'), function_call: z.object({ name: z.string() }) }), // DISABLED 2026-07-17 - forced named tool, see deprecation note above
  ]);

}

export namespace AixWire_API {

  /// Access

  export const Access_schema = z.discriminatedUnion('dialect', [
    anthropicAccessSchema,
    bedrockAccessSchema,
    geminiAccessSchema,
    ollamaAccessSchema,
    openAIAccessSchema,
  ]);

  /// Model

  export const Model_schema = z.object({
    id: z.string(),
    acceptsOutputs: z.array(z.enum(['text', 'image', 'audio'])),
    /**
     * A number is the temperature to send; an adapter may still drop it (thinking on, a top_p in its place).
     * Absent (none is set) and `null` (the client found the model to take none) both mean none is given: adapters
     * treat the two alike and both stay accepted here, as clients send either.
     */
    temperature: z.number().min(0).max(2).optional().nullable(), // null: the model takes none; absent: none is set
    maxTokens: z.number().min(1).optional(),
    topP: z.number().min(0).max(1).optional(),
    forceNoStream: z.boolean().optional(),

    /**
     * Constrain model response to a JSON schema for data extraction. Response will be valid JSON. Schema limitations vary by vendor.
     * Supported: Anthropic (output_format), OpenAI (response_format), Gemini (responseSchema)
     */
    strictJsonOutput: z.object({
      name: z.string().optional(),        // Required by OpenAI, optional elsewhere
      description: z.string().optional(), // Helps model understand the schema's purpose
      schema: z.any(),                    // JSON Schema object
    }).optional(),

    /**
     * Enable strict schema validation for tool/function call invocations. Guarantees tool inputs exactly match the input_schema. Eliminates validation/retry logic.
     * Supported: Anthropic (strict:true), OpenAI (strict:true). Gemini: not supported yet.
     */
    strictToolInvocations: z.boolean().optional(),

    /**
     * [OpenAI, 2025-03-11] This is the generic version of the `web_search_options.user_location` field
     * This AIX field mimics on purpose: https://platform.openai.com/docs/api-reference/chat/create
     */
    userGeolocation: z.object({
      city: z.string().optional(),      // free text input for the city of the user, e.g. San Francisco.
      region: z.string().optional(),    // free text input for the reg. of the user the user, e.g. California
      country: z.string().optional(),   // two-letter ISO country code of the user, e.g. US
      timezone: z.string().optional(),  // IANA timezone of the user, e.g. America/Los_Angeles
    }).optional(),


    // Cross-provider unified (but with semantic specialization) options

    /**
     * Union of all the possible reasoning effort values. Different dispatches will validate the
     * domain (subset) of values they support, but the client can send any of them and let the server handle it.
     */
    reasoningEffort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
    // REMOVE for 2.0.5: we used to have the parameters below - here for doc purposes only - parsing doesn't break if they are set (backward comp)
    // vndAntEffort: z.enum(['low', 'medium', 'high', 'max']).optional(),
    // vndGeminiThinkingLevel: z.enum(['high', 'medium', 'low', 'minimal']).optional(), // new param
    // vndOaiReasoningEffort: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(),
    // vndOaiReasoningSummary: z.enum(['none', 'detailed']).optional(),
    // vndGeminiShowThoughts: z.boolean().optional(),

    // Anthropic
    vndAntCodeSandbox: z.enum(['auto']).optional(), // standalone server-side code sandbox (also implied by Skills / programmatic tool calling)
    vndAntContainerId: z.string().optional(),
    vndAntInfSpeed: z.enum(['fast']).optional(),
    vndAntSkills: z.string().optional(),
    vndAntThinkingBudget: z.number().or(z.literal('adaptive')).nullable().optional(),
    vndAntToolSearch: z.enum(['regex', 'bm25']).optional(), // Tool Search Tool variant
    vndAntTransformInlineFiles: z.enum(['inline-file', 'inline-file-and-delete', 'discard']).optional(), // 'discard': delete upstream without embedding, a void notice in the chat
    vndAntWebDynamic: z.boolean().optional(),
    vndAntWebFetch: z.enum(['auto']).optional(),
    vndAntWebFetchMaxUses: z.number().int().min(1).max(50).optional(),
    vndAntWebSearch: z.enum(['auto']).optional(),
    vndAntWebSearchMaxUses: z.number().int().min(1).max(50).optional(),

    // Bedrock
    vndBedrockAPI: z.enum(['converse', 'invoke-anthropic', 'mantle', 'mantle-responses']).optional(),

    // DeepSeek - the web tools of its Messages wire
    vndDeepseekReadUrl: z.enum(['auto']).optional(),
    vndDeepseekWebSearch: z.enum(['auto']).optional(),

    // Gemini
    vndGeminiAPI: z.enum(['interactions-agent']).optional(), // opt-in per-model API dialect; unset = generateContent
    vndGeminiAgentViz: z.enum(['auto', 'off']).optional(), // agent_config.visualization; default 'auto' upstream
    vndGeminiAspectRatio: z.enum(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1']).optional(),
    vndGeminiCodeExecution: z.enum(['auto']).optional(),
    vndGeminiComputerUse: z.enum(['browser']).optional(),
    vndGeminiEnvironmentId: z.string().optional(), // [vndGeminiAPI === 'interactions-agent'] Gemini Interactions API session/sandbox handle from a prior turn (forward-carry; best-effort - if upstream rejects the env, the request fails and the error surfaces)
    vndGeminiGoogleSearch: z.enum(['unfiltered', '1d', '1w', '1m', '6m', '1y']).optional(),
    vndGeminiImageSize: z.enum(['1K', '2K', '4K']).optional(),
    vndGeminiMediaResolution: z.enum(['mr_high', 'mr_medium', 'mr_low']).optional(),
    vndGeminiThinkingBudget: z.number().optional(), // -1 for 'adaptive'
    vndGeminiUrlContext: z.enum(['auto']).optional(),

    // Moonshot
    vndMoonshotWebSearch: z.enum(['auto']).optional(),

    // OpenAI
    vndOaiCodeInterpreter: z.enum(['off', 'auto']).optional(),
    vndOaiContainerId: z.string().optional(), // [Responses] reuse a prior code-interpreter session container (caller checks expiry before setting)
    vndOaiImageGeneration: z.enum(['mq', 'hq', 'max', 'hq_edit' /* legacy -> hq */, 'hq_png' /* legacy -> hq */]).optional(), // legacy values still accepted from older bundles
    vndOaiPersistent: z.enum(['24h']).optional(), // [2026-12-11, OpenAI] [Responses] persistent reasoning (beta): a time budget in place of the effort level, which is then not sent
    vndOaiPersistentDeadlineItem: z.looseObject({ type: z.literal('reasoning_deadline'), id: z.string() }).optional(), // [Responses] the conversation's first `reasoning_deadline` item as the API issued it, sent back on persistent requests (set by the client from the history)
    vndOaiReasoningMode: z.enum(['standard', 'pro']).optional(), // [2026-07-09, OpenAI] [Responses] GPT-5.6+ reasoning.mode - 'pro' performs additional model work, billed at standard rates
    vndOaiServiceTier: z.enum(['flex', 'fast', 'ultrafast']).optional(), // [2026-09-03, OpenAI] request service_tier: flex (0.5x, slower) | fast (2x, faster) | ultrafast (6x, fastest; Responses only, 2026-09-29); native OpenAI only
    vndOaiResponsesAPI: z.boolean().optional(),
    vndOaiRestoreMarkdown: z.boolean().optional(),
    vndOaiVerbosity: z.enum(['low', 'medium', 'high']).optional(),
    vndOaiWebSearchContext: z.enum(['low', 'medium', 'high']).optional(),

    // OpenRouter - web tools run by OpenRouter itself, not by the model provider (types: aix.wiretypes.openrouter.ts)
    vndOrtWebSearch: z.union([OrtWebSearchTool_schema, z.literal('auto').transform((): OrtWebSearchTool => ({ via: 'plugin' }))]).optional(), // 'auto': the plain switch of clients built before 2026-09-08, which always got the plugin; drop when no longer seen
    vndOrtWebFetch: OrtWebFetchTool_schema.optional(),
    vndOrtMaxToolCalls: OrtMaxToolCalls_schema.optional(), // server-tool step budget for the request, across search and fetch

    // Perplexity
    vndPerplexityDateFilter: z.enum(['unfiltered', '1m', '3m', '6m', '1y']).optional(),
    vndPerplexitySearchMode: z.enum(['default', 'academic']).optional(),

    // xAI
    vndXaiCodeExecution: z.enum(['off', 'auto']).optional(),
    vndXaiSearchInterval: z.enum(['unfiltered', '1d', '1w', '1m', '6m', '1y']).optional(),
    vndXaiWebSearch: z.enum(['off', 'auto']).optional(),
    vndXaiXSearch: z.enum(['off', 'auto']).optional(),
    vndXaiXSearchHandles: z.string().optional(),

  });

  /// Resume Handle

  /**
   * Discriminated by upstream handle type:
   *  - vnd.oai.responses: OpenAI Responses API - GET /v1/responses/{id}
   *  - vnd.gem.interactions: Gemini Interactions API for background agents - GET-poll /v1beta/interactions/{id}
   */
  // Wire input for reattach: server only consumes `runId` (+ `startingAfter` for OpenAI). Timestamps live
  // on the persisted `DMessageGenerator.upstreamHandle` (client concerns) and on the `set-upstream-handle`
  // particle (server-to-client transport), but don't need to travel back in the reattach request.
  export const UpstreamHandle_schema = z.discriminatedUnion('uht', [
    z.object({
      uht: z.literal('vnd.oai.responses'),
      runId: UpstreamResourceId_schema, // upstream: OpenAI Responses `response.id`, placed in the URL path
      startingAfter: z.number().optional(), // the sequence number of event after which to start streaming
    }),
    z.object({
      uht: z.literal('vnd.gem.interactions'),
      runId: z.string(), // upstream: Gemini Interactions `interaction.id` (URL-encoded by the path builders)
    }),
  ]);

  /// Context

  export const ContextChatGenerate_schema = z.object({
    method: z.literal('chat-generate'),
    name: z.enum([

      // non-streaming AI operations
      'chat-ai-summarize',
      'chat-ai-title',
      'chat-attachment-prompts',  // - id of the first fragment
      'chat-followup-diagram',
      'chat-followup-htmlui',
      'chat-react-turn',
      'composer-condense-text',
      'draw-expand-prompt',
      'fixup-code',

      // streaming AI operations
      'ai-diagram',               // making a diagram - messageId
      'ai-flattener',             // flattening a thread - messageId of the first message
      'aifn-image-caption',       // generating image captions - attachmentId
      'beam-gather',              // fusing beam rays - fusionId
      'beam-scatter',             // scattering beam rays - rayId
      'call',                     // having a phone conversation - messageId of the first message
      'conversation',             // chatting with a persona - conversationId
      'persona-extract',          // extracting a persona from texts - chainId

      // temporary (nothing is more permanent than a temporary fix that works well)
      '_DEV_',

    ]),
    ref: z.string(),
  });

  // For future use
  // export const Context_schema = z.discriminatedUnion('method', [
  //   ContextChatGenerate_schema,
  // ]);

  /// Connection options

  export const ConnectionOptionsChatGenerate_schema = z.object({

    /**
     * Request an echo of the upstream AIX dispatch request. Fulfillment is decided by the server, and 'production' builds will NOT include 'headers', just the 'body'.
     */
    debugDispatchRequest: z.boolean().optional(),

    /**
     * Request profiling data for a streaming call: time spent preparing, connecting, waiting, receiving, etc. Fulfillment is decided by the server, and won't be available on 'production' builds.
     */
    debugProfilePerformance: z.boolean().optional(),

    /**
     * Applies a JSON override to the dispatch request body.
     */
    debugRequestBodyOverride: z.record(z.string(), z.unknown()).optional(),

    /**
     * Request a resumable connection, if the model/service supports it.
     * - enables response storage for resumability (first found in the OpenAI Responses API)
     */
    enableResumability: z.boolean().optional(),

    // Old ideas:
    // throttleParticleTransmitter: z.number().optional(), // in ms
    // retry: z.number().optional(), // retry upstream

  });

}

export namespace AixWire_API_ChatContentGenerate {

  /// Request

  export const Request_schema = z.object({
    systemMessage: AixWire_Content.SystemInstruction_schema.nullable(),
    chatSequence: z.array(AixWire_Content.ChatMessage_schema),
    tools: z.array(AixWire_Tooling.Tool_schema).optional(),
    toolsPolicy: AixWire_Tooling.ToolsPolicy_schema.optional(),
  });

  /// Response - Events Stream

  // const AixEventProto_schema = z.union([
  //   z.object({ t: z.string() }),
  //   z.object({ set: z.object({ model: z.string().optional() }) }),
  // ]);
  //
  // const AixControlProto_schema = z.object({
  //   type: z.enum(['start', 'done']),
  // });

}


///  Output Types from AIX

/**
 * This is the protocol for both the control objects sent by the tRPC streaming procedures,
 * and the thePartTransmitter/PartReassembler.
 *
 * VITAL: when transmitting anything that's "undefined", leave it out of the
 * object rather than setting it as 'undefined' as 'superjson' will mess it up
 * and tRPC decoding will be broken (very important!)
 */
export namespace AixWire_Particles {

  /** Unified particle representation for outputs of chatGenerate */
  export type ChatGenerateOp =
    | ChatControlOp
    | TextParticleOp
    | PartParticleOp;


  // ChatControl

  export type ChatControlOp =
  // | { cg: 'start' } // not really used for now
    | { cg: 'end', terminationReason: CGEndReason /* we know why we're sending 'end' */, tokenStopReason?: GCTokenStopReason /* we may or not have gotten a logical token stop reason from the dispatch */ } // facts only, once, last: every explanation travels before it, as an aix-issue
    | { cg: 'aix-issue', issue: DAixIssue } // the record (aix.issues.ts), live, at its place in the stream
    | { cg: 'aix-info', ait: 'flow-cont' /* important: establishes a checkpoint */, text: string }
    | { cg: 'aix-retry-reset', rScope: 'srv-dispatch' | 'srv-op' | 'cli-ll', rClearStrategy: 'none' | 'since-checkpoint' | 'all', reason: string, attempt: number, maxAttempts: number, phase: 'waiting' | 'started' | 'gave-up' /* what the message announces: the wait before the attempt, the attempt beginning, no attempts left */, delayMs: number /* the wait; sent in every phase, as a client older than `phase` reads the phase from it: > 0 waiting, else gave-up */, causeHttp?: number, causeConn?: string, calm?: true /* the retry profile marks the condition as expected (e.g. a busy best-effort tier): rendered without alarm */ }
    | { cg: 'set-metrics', metrics: CGSelectMetrics }
    | { cg: 'set-model', name: string }
    | { cg: 'set-provider-infra', label: string }
    | { cg: 'set-upstream-handle', handle: { uht: 'vnd.oai.responses' | 'vnd.gem.interactions', runId: string, createdAt: number | null, expiresAt: number | null } }
    | { cg: '_debugDispatchRequest', security: 'dev-env', dispatchRequest: { url: string, headers: string, body: string, bodySize: number } } // may generalize this in the future
    | { cg: '_debugProfiler', measurements: Record<string, number | string>[] };

  export type CGEndReason =     // the reason for the end of the chat generation
    | 'done-dialect'            // OpenAI signals the '[DONE]' event, or Anthropic sends the 'message_stop' event
    | 'done-dispatch-aborted'   // this shall never see the light of day, as it was a reaction to the intake being aborted first
    | 'done-dispatch-closed'    // dispatch connection closed, which is not a 'good' ending reason, as logic should have ended it with done-dialect/issue-dialect
    | 'issue-dialect'           // [1] ended because a dispatch encountered an issue, such as out-of-tokens, recitation, etc.
    | 'issue-dispatch-rpc';     // [2] ended because of an issue


  // Token stop reasons, grouped by class. The class is the one grouping shared by the edge (analytics) and the
  // browser (reassembler outcome): 'ok' is the only success, 'truncated' is an error typed apart, 'error' is the rest.
  export type GCTokenStopReason = _GCTokenStopReason_Ok | _GCTokenStopReason_Truncated | _GCTokenStopReason_Error;
  type _GCTokenStopReason_Ok =
    | 'ok'                      // clean, including reaching 'stop sequences'
    | 'ok-tool_invocations';    // clean & tool invocations
  type _GCTokenStopReason_Truncated =
    | 'out-of-tokens';          // got out of tokens: the output is cut, kept but not usable as-is
  type _GCTokenStopReason_Error =
    | 'cg-issue'                // [1][2] chat-generation issue: the aix-issue that failed the generation explains it
    | 'filter-content'          // content filter (e.g. profanity)
    | 'filter-recitation'       // recitation filter (e.g. recitation)
    | 'filter-refusal';         // safety refusal filter (e.g. Anthropic safety concerns)

  type GCStopClass = 'ok' | 'truncated' | 'error';

  /** The projections of one wire stop reason: the class (edge analytics), the stored stop reason (DMessageGenerator.tokenStopReason, the client's persisted fact), the user-facing message appended on a cut */
  export type GCStopReasonRow = { class: GCStopClass; stored: DMessageGenerator['tokenStopReason']; message?: string };

  /** One row per wire stop reason, read through gcStopReasonRow() only: a wire value may be unknown to this build. */
  const GC_STOP_REASONS = {
    'ok':                  { class: 'ok', stored: undefined },
    'ok-tool_invocations': { class: 'ok', stored: undefined },
    'out-of-tokens':       { class: 'truncated', stored: 'out-of-tokens' },
    'cg-issue':            { class: 'error', stored: 'issue' },
    // emitted by: OpenAI content_filter, Gemini SAFETY/BLOCKLIST/PROHIBITED_CONTENT/SPII/IMAGE_*, Bedrock content filter
    'filter-content':      { class: 'error', stored: 'filter', message: 'Response blocked by the provider\'s content filter.' },
    // emitted by: Gemini RECITATION/IMAGE_RECITATION (note: can be FP-prone on benign content like code/quotes)
    'filter-recitation':   { class: 'error', stored: 'filter', message: 'Response blocked - potential copyrighted/recited content.' },
    // emitted by: Anthropic stop_reason=refusal, Gemini LANGUAGE (unsupported)
    'filter-refusal':      { class: 'error', stored: 'filter', message: 'Response refused by the provider\'s safety classifier.' },
  } as const satisfies Record<GCTokenStopReason, GCStopReasonRow>;

  /** Row of a wire stop reason; undefined for a reason this build does not know (a newer server or peer). Own keys only: `in` passes 'toString'. */
  export function gcStopReasonRow(reason: string): GCStopReasonRow | undefined {
    return _isGCTokenStopReason(reason) ? GC_STOP_REASONS[reason] : undefined;
  }

  function _isGCTokenStopReason(reason: string): reason is GCTokenStopReason {
    return Object.hasOwn(GC_STOP_REASONS, reason);
  }

  /**
   * NOTE: break compatibility with this D-stored-type only when we'll
   * start to need backwards-incompatible Particle->Reassembler flexibility,
   * which can't be just extended in the D-stored-type.
   *
   * We are now duplicating this, to force the type checker to reveal any discrepancies.
   */
  export type CGSelectMetrics = {
    // T = milliseconds
    TIn?: number,         // Portion of Input tokens which is new (not cached)
    TCacheRead?: number,
    TCacheWrite?: number,
    TOut?: number,
    TOutR?: number,       // Portion of TOut that was used for reasoning (e.g. not for output)
    // TOutA?: number,    // Portion of TOut that was used for Audio

    // n = Counts of per-call billed server tools
    nWebSearch?: number,  // web searches executed
    nWebFetch?: number,   // web fetches executed
    nCodeExec?: number,   // hosted code executions, container sub-tools included

    // dt = milliseconds
    dtStart?: number,
    dtInner?: number,
    dtAll?: number,

    // v = Tokens/s
    vTOutInner?: number,  // TOut / dtInner

    // $c = Cents of USD
    $cReported?: number,  // Total cost in cents as reported by provider (e.g. Perplexity usage.cost.total_cost)
    $xPrice?: number,     // Provider-confirmed price multiplier vs listed rates, from the echoed service tier (flex 0.5, fast 2, ...)
  };

  // TextParticle / PartParticle - keep in line with the DMessage*Part counterparts

  export type TextParticleOp =
    | { t: string }; // special: incremental text, but with a more optimized/succinct representation compared to { p: 't_', i_t: string }

  export type PartParticleOp =
    | { p: '❤' } // heart beat
    | { p: 'tr_', _t: string, weak?: 'tag', restart?: boolean } // reasoning text, incremental; could be a 'weak' detection, e.g. heuristic from '<think>' rather than API-provided
    | { p: 'trs', signature: string } // reasoning signature
    | { p: 'trr_', _data: string } // reasoning raw (or redacted) data
    // | { p: 'ii', mimeType: string, i_b64?: string /* never undefined */ }
    // | { p: '_ii', i_b64: string }
    // | { p: 'di', type: string, ref: string, l1Title: string, i_text?: string /* never undefined */ }
    // | { p: '_di', i_text: string }
    | { p: 'fci', id: string, name: string, i_args?: string /* never undefined */ }
    | { p: '_fci', _args: string }
    | { p: 'cei', id: string, language: string, code: string, author: 'gemini_auto_inline' | 'code_interpreter' }
    | { p: 'cer', id: string, error: DMessageToolResponsePart['error'], result: string, executor: 'gemini_auto_inline' | 'code_interpreter', environment: DMessageToolResponsePart['environment'] }
    | { p: 'ia', mimeType: string, a_b64: string, label?: string, generator?: string, durationMs?: number } // inline audio, complete
    | { p: 'ii', mimeType: string, i_b64: string, label?: string, generator?: string, prompt?: string, hintSkipResize?: boolean } // inline image, complete
    | { p: 'iv', mimeType: string, v_b64: string, label?: string, generator?: string } // inline video, complete (EXPERIMENTAL: Gemini Omni; client plays it in-memory and does NOT persist it)
    /**
     * Model Operation - tracks instant model's operation(s) state, primarily for hosted tools.
     * - state is 'active' unless specified otherwise, 'error' is done too
     * - shall be called 'mos' but for legacy/compatibility it's still 'vp' (backwards comp to simple void placeholder particles)
     */
    | { p: /*'mo'*/ 'vp', opId: string, text: string, mot: 'search-web' | 'gen-image' | 'code-exec', state?: 'done' | 'error', parentOpId?: string, iTexts?: string[], oTexts?: string[] }
    | { p: 'urlc', title: string, url: string, num?: number, from?: number, to?: number, text?: string, pubTs?: number } // url citation - pubTs: publication timestamp
    /**
     * Void Notice - inline, display-only, dismissible, never sent upstream.
     * - `text`/`detail` are the common rendering, composed by the sender; `detail` may use a markdown subset:
     *   blank-line paragraphs, '- ' bullets, inline **label**, *excerpt* and `code`
     * - `nt` (notice type) carries the structured facts of each notice, so clients can later filter, log
     *   or render a type specially without re-parsing text; add a variant per new notice, no catch-all
     */
    | { p: 'vnt', text: string, detail?: string, level?: 'warn' } & ( // `level` 'warn': the sender judged this notice unexpected (e.g. a reasoning reset inside a paused turn); default is informational
      | { nt: 'input-transform', itt: 'thinking-dropped', cause: 'prefix-changed' | 'model-switch' | (string & {}), reason: string, paths: string[] } // the server rewrote our request: dropped replayed thinking blocks, one particle per vendor reason; `cause` normalizes `reason` (open set), `paths` are wire locations. 'prefix-changed' is deliberately unspecific: the vendor's 'prefix_binding_mismatch' covers system/tools/message edits alike and doesn't say which - don't narrow it to "history edited" in copy, that's provably wrong for tool/system changes. client-side log for now
      | { nt: 'input-transform', itt: 'tools-dropped', tools: string[] } // our adapter left out tools the user turned on, which this model or API cannot take with the rest of the request; `tools` as the request names them. Sent by the dispatch (ChatGenerateDispatch.notices), before any content
      | { nt: 'hres-discarded', kind: 'vnd.ant.file', fileId: string, filename?: string } // a provider-hosted file deleted by the Save policy without embedding; it may still exist in the model's sandbox
      | { nt: 'flow-cont', kind: 'vnd.ant.pause_turn', turn: number } // the generation continued in a new upstream request at this point (hosted-tool loop paused itself); rendered as a divider, `turn` is the 1-based continuation count
      )
    | { p: 'hres' } & ( // hosted resource - provider-hosted resource
      | { kind: 'vnd.ant.file', fileId: string, containerId?: string }
      | { kind: 'vnd.gem.file', fileName: string, mimeType: string, isVideo?: boolean } // [Gemini Omni] Files-API artifact (e.g. delivery:uri video): re-fetchable by `files/{id}` name for ~48h via the key-proxied Gemini download route
      | { kind: 'vnd.oai.container_file', fileId: string, containerId: string, filename?: string } // OpenAI code-interpreter container file (download via /v1/containers/.../files/.../content)
      | { kind: 'inline-download', mimeType: string, b64: string, filename?: string } // inline bytes (e.g. Gemini code-exec file): client downloads & discards, never stored/re-fetchable
      )
    | { p: 'svs' } & ( // set vendor state - vendor-specific opaque protocol state
      | { vendor: 'anthropic', state: { container: { id: string; expiresAt: string } } } // message-level - container reuse
      | { vendor: 'openai-container', state: { container: { id: string; expiresAt: string } } } // message-level - OpenAI Responses code-interpreter container reuse; 20min TTL stamped by parser
      | { vendor: 'openai-persistent', state: { deadlineItem: { type: 'reasoning_deadline'; id: string; [field: string]: unknown } } } // message-level - OpenAI persistent reasoning: the response's `reasoning_deadline` item as issued, sent back by later persistent requests
      | { vendor: 'gemini-envid', state: { environment: { id: string; expiresAt: string | null } } } // message-level - Gemini Interactions sandbox handle (today: Antigravity); 7d TTL stamped by parser
      | { vendor: 'gemini', state: { thoughtSignature: string } } // fragment-level
      | { vendor: AixWire_Vendors.RspVendor, state: { reasoningItem?: { id?: string, encryptedContent?: string }, messagePhase?: 'commentary' | 'final_answer' } } // fragment-level, one namespace per Responses vendor (AixWire_Vendors.RSP_VENDORS): reasoningItem attaches to the last (ma) fragment; messagePhase breaks + tags the NEXT text fragment. Vendor-private (keys + server-side ids), never crosses namespaces
      // | { vendor: string, state: Record<string, unknown> } // disable catch-all becasue it forces casts in type discriminations
      )
    ;

}
