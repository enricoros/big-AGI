import type { Immutable } from '~/common/types/immutable.types';
import type { LiveFileId } from '~/common/livefile/liveFile.types';
import { agiId } from '~/common/util/idUtils';
import { ellipsizeMiddle, humanReadableHyphenated } from '~/common/util/textUtils';

import { aixIssueFails, aixIssuePlainText, type DAixIssue } from '~/modules/aix/shared/aix.issues';


/// Fragments - forward compatible ///

// The Message Fragment is the smallest unit of a message, and can be of different types that wrap
// a 'Part' with a type discriminator and extra information (like a title). Notes:
// - fId: Fragment ID (8 bytes), unique within the container only

/*export type DSystemInstructionFragment = DMessageBaseFragment<'system',
  | DMessageTextPart
> & {
  // UI attributes for a great system message, e.g. has it been edited, etc.
  editable?: boolean;
  deletable?: boolean;
  modified?: boolean;
};*/

export type DMessageFragment =
  | DMessageContentFragment
  | DMessageAttachmentFragment
  | DMessageVoidFragment
  // | DMessageBeamFragment
  | _SentinelFragment
  ;

/**
 * Content Fragments: understood by ai and humans, processed by llms and stored
 */
export type DMessageContentFragment = _DMessageFragmentWrapper<'content',
  | DMessageTextPart              // plain text or mixed content -> BlockRenderer
  | DMessageReferencePart         // reference (e.g. zync entity) Content, such as a Asset (image, audio, PFD, etc.), chat, persona, etc.
  | DMessageImageRefPart          // large image
  | DMessageToolInvocationPart    // shown to dev only, signature of the llm function call
  | DMessageToolResponsePart      // shown to dev only, response of the llm
  | DMessageHostedResourcePart    // provider-hosted resource (e.g. Anthropic file from Skills) with download affordance
  | DMessageErrorPart             // red message, e.g. non-content application issues
  | DMessageAixIssuePart          // an issue of a chat generation, as its typed record
  | _SentinelPart
>;

/**
 * Attachment Fragments: higher level representation of content, usually from attachments,
 * - image references, documents, etc.
 * - may still have upstream links for instance
 */
export type DMessageAttachmentFragment = _DMessageFragmentWrapper<'attachment',
  | DMessageDocPart               // document Attachment
  | DMessageReferencePart         // reference (e.g. zync entity) Attachment
  | DMessageImageRefPart          // image Attachment
  | _SentinelPart
> & {
  title: string;                  // label of the attachment (filename, named id, content overview, title..)
  caption: string;                // additional information, such as provenance, content preview, etc.
  created: number;
  liveFileId?: LiveFileId;        // [LiveFile] Optional. Relate to a LiveFile; if present, it may still be invalid, hence we cleanup on load
};

/**
 * Void Fragments: reasoning, annotations and UI placeholders outside ordinary content.
 * Reasoning is stored and can be replayed to providers; transient placeholders are removed on completion.
 */
export type DMessageVoidFragment = _DMessageFragmentWrapper<'void',
  | DVoidModelAnnotationsPart     // (non submitted) model references, citations, etc.
  | DVoidModelAuxPart             // model reasoning and continuity data; replay depends on the provider
  | DVoidPlaceholderPart          // (non submitted) placeholder to be replaced by another part
  | _SentinelPart
>;

export type DVoidFragmentModelAnnotations = _NarrowFragmentToPart<DMessageVoidFragment, DVoidModelAnnotationsPart>;
type _DVoidFragmentModelAux = _NarrowFragmentToPart<DMessageVoidFragment, DVoidModelAuxPart>;
type _DVoidFragmentPlaceholder = _NarrowFragmentToPart<DMessageVoidFragment, DVoidPlaceholderPart>;
type _NarrowFragmentToPart<TFragment extends DMessageFragment, TPart> = TFragment & { part: TPart };


// Future Examples: up to 1 per message, containing the Rays and Merges that would be used to restore the Beam state - could be volatile (omitted at save)
// could not be the data store itself, but only used for save/reload
// export type DMessageBeamFragment = DMessageBaseFragment<'beam'> & {
//   ft: 'beam',
//   fId: DMessageFragmentId;
//   beam: { rays: any[], merges: any[], ... };
// }

// Sentinel: force the typesystem to work, bark, and detect/reveal corner cases - unused aside from revealing fragment type issues
type _SentinelFragment = { ft: '_ft_sentinel', fId: DMessageFragmentId };

export type DMessageFragmentId = string; // not unique, 8 bytes
type _DMessageFragmentWrapper<TFragment, TPart extends { pt: string }> = {
  ft: TFragment;
  fId: DMessageFragmentId;
  part: TPart;
  originId?:
    | 'cha-per-re-um-pre' | 'cha-per-re-um-post' // see DPersona.appChat.DPersonaChatReinforcement
    | 'cha-live-feed-frame' // camera/screen frame attachments, see sampleLiveFeedsAsFragments
    | 'cha-live-feed-state' // the live feeds' vision state text appended to the user message, not the prompt
    | (string & {}); // optional, for multi-model, identifies which actor produced this fragment
  vendorState?: DMessageFragmentVendorState; // optional vendor-specific protocol state (opaque, lossy-safe)
}

/**
 * Carries opaque vendor metadata required for protocol correctness - i.e. state continuity tokens, encrypted signatures, protocol quirks.
 * - Lossy-safe: Can be dropped during conversion/export without breaking functionality.
 * - Graceful-degrade on missing.
 */
export type DMessageFragmentVendorState = Record<string, unknown> & DMessageFragmentVendorStateKnown;
export type DMessageFragmentVendorStateKnown = {
  // Future: anthropic?: { ... }
  gemini?: {
    thoughtSignature?: string; // Gemini 3+ - echoed back to maintain reasoning context
  };
  // Responses-API vendors (AixWire_Vendors.RSP_VENDORS in aix.wiretypes.ts): one namespace each, same shape. The handles are
  // vendor-server-private (encryption keys + item ids): OpenAI's never go to xAI or Meta, and vice versa.
  metaai?: _DMessageFragmentRspState;
  openai?: _DMessageFragmentRspState;
  sakanaai?: _DMessageFragmentRspState;
  xai?: _DMessageFragmentRspState;
}

// Responses-API continuity state, one namespace per vendor (mirrors AixWire_Parts._vnd.<AixWire_Vendors.RspVendor>)
type _DMessageFragmentRspState = {
  // reasoning item continuity handle (rs_... id + encrypted_content), replayed on follow-up requests to the SAME vendor
  reasoningItem?: { id?: string; encryptedContent?: string; };
  // message phase on text fragments: 'commentary' (preamble/progress) vs 'final_answer'; replayed on follow-up requests
  phase?: 'commentary' | 'final_answer';
};



/// Parts - STABLE ///

// - Data at rest: these are used in the DMessage objects
// - DO NOT CHANGE - think twice (data at rest)
// Small and efficient (larger objects need to only be referred to)

export type DMessageTextPart = { pt: 'text', text: string };

export type DMessageErrorPart = { pt: 'error', error: string, hint?: DMessageErrorPartHint };

/**
 * An issue of a chat generation, where it arrived, whatever its effect: the record is the data, every reader derives from
 * it (aix.issues.ts, aix.issues.policy.ts). Not editable. Copied verbatim (structuredClone): a field or code a newer build
 * added must survive this build. AIX writes no error parts: those stay for stored messages and non-AIX producers.
 */
export type DMessageAixIssuePart = { pt: 'aix.issue', issue: DAixIssue };

// Data at rest only: no longer written or read, carried by copies. Before the issue records (DMessageAixIssuePart) AIX
// stored 'aix-client-aborted', 'aix-net-disconnected', 'aix-request-exceeded', 'aix-response-captive', 'aix-net-unknown',
// 'aix-processing-error' and the media processing hints here
type DMessageErrorPartHint = string;

/**
 * @deprecated replaced by DMessageZyncAssetReferencePart to an image asset; here for migration purposes
 */
export type DMessageImageRefPart = { pt: 'image_ref', dataRef: DMessageDataRef, altText?: string, width?: number, height?: number };

export type DMessageDocPart = { pt: 'doc', vdt: DMessageDocMimeType, data: DMessageDataInline, ref: string, l1Title: string, version?: number, meta?: DMessageDocMeta };
type DMessageDocMimeType =
// | 'application/vnd.agi.ego.fragments'         // for attaching messages
// | 'application/vnd.agi.imageRef'    // for image attachments with da - NO: makes no sense, as doc contains data
// | 'application/vnd.agi.plantuml'
// | 'image/svg+xml'
// | 'text/csv'                        // table editor
// | 'text/html'                       // can be rendered in iframes (RenderCode[HTML])
// | 'text/markdown'                   // can be rendered as markdown (note that text/plain can also)
  | 'application/vnd.agi.code'        // Blocks > RenderCode (it's a text/plain)
  | 'application/vnd.agi.ocr'         // images/pdfs converted as text
  | 'text/plain'                      // e.g. clipboard paste
  ;
type DMessageDocMeta = {
  codeLanguage?: string;
  srcFileName?: string;
  srcFileSize?: number;
  srcOcrFrom?: 'image' | 'pdf' | 'image-caption';
}


export type DMessageReferencePart =
  | DMessageZyncAssetReferencePart
  // | DMessageURLReferencePart // External: URLs, cloud storage, local files
  // | DMessageCloudStorageReferencePart // External: Google Drive, Dropbox, OneDrive
  // | DMessageLocalFileReferencePart // Local: File system references, Live Files
  | _DMessageReferencePartBase<'_sentinel'>;

type _DMessageReferencePartBase<TRt extends string, TRefSpecificFields = {}> = {
  pt: 'reference';
  rt: TRt;
} & TRefSpecificFields;

type _DMessageZyncReferencePart<TZT extends ZYNC.Typename, TZTSpecificFields = {}> = _DMessageReferencePartBase<'zync', {
  zType: TZT;
  zUuid: ZYNC_Entity.UUID;
  // zRelationship: 'live', ...
  zRefSummary?: DMessageTextPart;  // text summary of the reference for text-only models and accessibility
} & TZTSpecificFields>;
const MAX_ZYNC_REFERENCE_SUMMARY_LEN = 512; // max alt text length for Zync Asset Reference Parts

export type DMessageZyncAssetReferencePart = _DMessageZyncReferencePart<'asset', {
  // denorm fields for quick display
  assetType: 'image' | 'audio'
  // to be used during migration, then ignored
  _legacyImageRefPart?: {
    pt: 'image_ref';
    dataRef: Extract<DMessageDataRef, { reftype: 'dblob' }>;
    altText?: string;
    width?: number;
    height?: number;
  };
}>;

// type _DMessageZyncChatReferencePart = _DMessageZyncReferencePart<'chat', { messageAnchor?: string; }>;
// type _DMessageZyncPersonaReferencePart = _DMessageZyncReferencePart<'persona', { Persona referencing, e.g. what aspect, what purpose, what content, ... }>;

// TEMP: placehoders to avoid circular deps during the transition times
namespace ZYNC { export type Typename = 'asset' | '_sanity_sentinel_'; }
namespace ZYNC_Entity { export type UUID = string; }


export type DMessageToolInvocationPart = {
  pt: 'tool_invocation',
  /** Matches the corresponding tool_response's id for pairing - set by the LLM, unique per message, at least */
  id: string,
  invocation: {
    type: 'function_call'
    name: string;             // REQUIRED. Name of the function as passed from the definition
    args: string /*| null*/;  // JSON-encoded object (only objects are supported), if null there are no args and it's just a plain invocation
    // temporary, not stored
    _description?: string;    // Description from the definition
    _args_schema?: object;    // JSON Schema { type: 'object', properties: { ... } } from the definition
  } | {
    type: 'code_execution';
    language: string;
    code: string;
    author: DMessageToolCodeExecutor;
  }
};

export type DMessageToolResponsePart = {
  pt: 'tool_response',
  /** Set by the response (or upstream server hosted response), matches the corresponding tool_invocation's id for pairing */
  id: string,
  error: boolean | string,
  response: {
    type: 'function_call';
    name: string;             // Name of the function that produced the result
    result: string;           // The output
  } | {
    type: 'code_execution';
    result: string;           // The output
    executor: DMessageToolCodeExecutor;
  },
  environment: DMessageToolEnvironment,
};
type DMessageToolEnvironment = 'upstream' | 'server' | 'client';
type DMessageToolCodeExecutor = 'gemini_auto_inline' | 'code_interpreter';


/**
 * Hosted resource - any externally-resolvable resource referenced by handle: provider-hosted files
 * (Anthropic Skills/code-exec, Gemini Files, OpenAI containers) and public URLs (user-added video).
 *
 * Invariants (keep these, they prevent data debt):
 * - AUTHORSHIP IS POSITIONAL: who contributed the resource = the containing message's role, like every
 *   other part. Never add an author/origin field - a fragment moved across roles re-means correctly.
 * - `via` names the RESOLVING NAMESPACE (who can turn the handle into bytes), nothing else. Lifecycle is
 *   structural where it matters (anthropic: containerId present = ephemeral container file, absent = Files API).
 * - WIRE LAW: user-authored resources never drop silently (native lowering or honest text degradation);
 *   assistant-authored ones may no-op on replay (their tool results already carry the knowledge).
 * - Lowering dispatches on role x via; new capabilities (e.g. user Files-API uploads) are new lowering
 *   cases, never new part shapes.
 */
export type DMessageHostedResourcePart = {
  pt: 'hosted_resource';
  muted?: boolean;  // user state, not identity: keep in chat but lower as honest text (hostedResourceMutedText) instead of media - only settable on 'url' resources for now (the only user-authored via)
  resource:
    | { via: 'anthropic', fileId: string, containerId?: string }
    | { via: 'gemini-file', fileName: string, mimeType: string, isVideo?: boolean /* NOTE: more metadata incl expiration time can be fetched by fileName */ } // [Gemini] Files-API artifact (e.g. Omni video via delivery:uri) - re-fetchable for ~48h via the key-proxied Gemini download route
    | { via: 'openai-container', fileId: string, containerId: string, filename?: string } // OpenAI code-interpreter container file
    | {
      // URL-referenced media on a public host (e.g. YouTube, direct .mp4) - the provider fetches it server-side; we never download it
      via: 'url',
      url: string,                                // canonical identity: normalized YouTube watch URL or direct https media URL
      mediaKind: 'video',                         // future: 'audio'
      mimeType?: string,                          // set for direct media URLs (e.g. 'video/mp4'); absent for YouTube
      // FUTURE (no producer yet - enable with the trim/sampling UI; kept FLAT so plain {...spread} recreates the resource):
      // clipStartSec?: number,                   // trim start -> Gemini videoMetadata.startOffset (verified: bills only the slice)
      // clipEndSec?: number,                     // trim end -> Gemini videoMetadata.endOffset
      // fps?: number,                            // sampling override -> Gemini videoMetadata.fps (default: 1)
    };
};


type DVoidModelAnnotationsPart = {
  pt: 'annotations',
  annotations: readonly DVoidWebCitation[],
};

export type DVoidWebCitation = {
  type: 'citation',
  url: string,
  vndGemVertexUrl?: string, // the Gemini grounding redirect that url replaced once resolved, kept for a faithful replay
  title: string,
  refNumber?: number,
  pubTs?: number, // publication timestamp
  ranges: readonly { startIndex: number, endIndex: number, textSnippet?: string }[],
};


export type DVoidModelAuxPart = {
  pt: 'ma',
  aType: 'reasoning', // note, we don't specialize to 'ant-thinking' here, as we can infer it from the presence of textSignature or redactedData
  aText: string,
  // [Anthropic] attributes, if present, they imply "Extended Thinking" object(s)
  textSignature?: string,
  redactedData?: readonly string[],
};


export type DVoidPlaceholderPart = {
  pt: 'ph',
  pText: string,
  pDetail?: string,        // extra detail for the render (e.g. tooltip)

  // render type
  pType?:
    | 'chat-gen-follow-up'   // a follow-up is being generated
    | 'notice',              // neutral dismissible notice (e.g. earlier reasoning dropped): survives generation, deleted by the user
  pNoticeKind?: 'input-transform' | 'hres-discarded' | 'flow-cont' | 'no-stop-reason' | 'late-issue', // for 'notice': the AIX notice type it came from, for per-kind UI policy (e.g. input-transform yields to errors, flow-cont renders as a divider, no-stop-reason and late-issue: stored before the AIX issue records, which replace them - in data at rest, no longer written)
  pNoticeLevel?: 'warn', // for 'notice': the sender judged it unexpected (e.g. a reasoning reset inside a paused turn); absent = informational

  // operation history for stacked progress UI
  opLog?: readonly DVoidPlaceholderMOp[],

  // NOTE: the following should be extracted as its own part over time
  aixControl?:
    | { ctl: 'ac-info', ait: 'flow-cont' }
    | DVoidPlaceholderAixControlRetry,
};

export type DVoidPlaceholderMOp = {
  readonly opId: string,  // upstream operation ID (srvtoolu_*, item_id, etc.)
  readonly mot: 'search-web' | 'gen-image' | 'code-exec',
  text: string,  // latest status text
  state: 'active' | 'done' | 'error',  // lifecycle state
  iTexts?: readonly string[],  // decorative input context (e.g., search queries, code snippets, gen image prompt)
  oTexts?: readonly string[],  // decorative output context (e.g., result urls, code exec outputs, file IDs, error details)
  readonly parentOpId?: string,  // parent operation ID for nesting (e.g., code_execution that triggered this web_search)
  readonly level: number,  // nesting depth (0 = root, inferred from parentOpId)
  readonly cts: number,  // client timestamp (first seen)
};

type DVoidPlaceholderAixControlRetry = {
  ctl: 'ec-retry',  // control type: error correction retry
  rScope: 'srv-dispatch' | 'srv-op' | 'cli-ll',  // srv-dispatch: dispatch fetch, srv-op: operation-level, cli-ll: client low-level
  rAttempt?: number,  // attempt number (starts from 2 to be clear it's a retry)
  rStrat?: 'cli-ll-reconnect' | 'cli-ll-resume',  // strategy for cli-ll scope (reconnect: new request, resume: continue from handle)
  rCauseHttp?: number,  // HTTP status code if available (e.g., 429, 503, 502)
  rCauseConn?: string,  // cause, if known: the fetch error category (srv-dispatch), the vendor's error code (srv-op), the issue's causeCode (cli-ll); older stored data holds values such as 'net-disconnected'
  rCalm?: true,  // the retry profile marks the condition as expected (e.g. a busy best-effort tier): render without alarm
};


type _SentinelPart = { pt: '_pt_sentinel' };


//
// Message Data - DO NOT CHANGE - think twice (data at rest)
//
// We use a Ref and the DBlob framework to store media locally, or remote URLs
//

export type DMessageDataInline =
  | { idt: 'text', text: string, mimeType?: string /* optional, assuming the upper layers have mime already */ }; // | { idt: 'base64', base64: string };

export type DMessageDataRef =
  | { reftype: 'url'; url: string } // remotely accessible URL - NOTE: not used right now, this is more of a sentinel
  | { reftype: 'dblob'; dblobAssetId: DBlobAssetId, mimeType: string; bytesSize: number; } // reference to a DBlob
  ;
type DBlobAssetId = string; // legacy type, expended here (not included) for migration purposes


/// Helpers - Fragment Type Guards - (we don't need 'fragment is X' since TypeScript 5.5.2)

export function isContentFragment(fragment: DMessageFragment): fragment is DMessageContentFragment {
  return fragment.ft === 'content' && !!fragment.part?.pt;
}

export function isTextContentFragment(fragment: DMessageFragment): fragment is DMessageContentFragment & { part: DMessageTextPart } {
  return fragment.ft === 'content' && fragment.part.pt === 'text';
}

export function isAttachmentFragment(fragment: DMessageFragment): fragment is DMessageAttachmentFragment {
  return fragment.ft === 'attachment' && !!fragment.part?.pt;
}

export function isContentOrAttachmentFragment(fragment: DMessageFragment) {
  return fragment.ft === 'content' || fragment.ft === 'attachment';
}


export function isVoidFragment(fragment: DMessageFragment): fragment is DMessageVoidFragment {
  return fragment.ft === 'void' && !!fragment.part?.pt;
}

export function isVoidAnnotationsFragment(fragment: DMessageFragment): fragment is DVoidFragmentModelAnnotations {
  return fragment.ft === 'void' && fragment.part.pt === 'annotations';
}

export function isVoidPlaceholderFragment(fragment: DMessageFragment): fragment is _DVoidFragmentPlaceholder {
  return fragment.ft === 'void' && fragment.part.pt === 'ph';
}

export function isVoidThinkingFragment(fragment: DMessageFragment): fragment is _DVoidFragmentModelAux {
  return fragment.ft === 'void' && fragment.part.pt === 'ma' && fragment.part.aType === 'reasoning';
}


export function isZyncAssetReferencePart(part: DMessageContentFragment['part'] | DMessageAttachmentFragment['part']): part is DMessageZyncAssetReferencePart {
  return part.pt === 'reference' && part.rt === 'zync' && part.zType === 'asset';
}

export function isZyncAssetImageReferencePart(part: DMessageContentFragment['part'] | DMessageAttachmentFragment['part']): part is DMessageZyncAssetReferencePart {
  return part.pt === 'reference' && part.rt === 'zync' && part.zType === 'asset' && part.assetType === 'image';
}

export function isZyncAssetImageReferencePartWithLegacyDBlob(part: DMessageContentFragment['part'] | DMessageAttachmentFragment['part']): part is DMessageZyncAssetReferencePart {
  return part.pt === 'reference' && part.rt === 'zync' && part.zType === 'asset' && part.assetType === 'image' && part._legacyImageRefPart?.dataRef?.reftype === 'dblob';
}

export function isDocPart(part: DMessageContentFragment['part'] | DMessageAttachmentFragment['part']) {
  return part.pt === 'doc';
}

export function isImageRefPart(part: DMessageContentFragment['part'] | DMessageAttachmentFragment['part']) {
  return part.pt === 'image_ref';
}

/** An image of either generation: a legacy image ref, or a zync asset reference to an image. */
export function isImagePart(part: DMessageContentFragment['part'] | DMessageAttachmentFragment['part']): boolean {
  return isImageRefPart(part) || isZyncAssetImageReferencePart(part);
}

export function isTextPart(part: DMessageContentFragment['part']) {
  return part.pt === 'text';
}

export function isErrorPart(part: DMessageContentFragment['part']) {
  return part.pt === 'error';
}

export function isAixIssuePart(part: DMessageContentFragment['part']): part is DMessageAixIssuePart {
  return part.pt === 'aix.issue';
}

export function isToolInvocationPart(part: DMessageContentFragment['part']): part is DMessageToolInvocationPart {
  return part.pt === 'tool_invocation';
}

export function isToolResponsePart(part: DMessageContentFragment['part']): part is DMessageToolResponsePart {
  return part.pt === 'tool_response';
}

export function isToolResponseFunctionCallPart(part: DMessageContentFragment['part']): part is DMessageToolResponsePart & { response: { type: 'function_call' } } {
  return part.pt === 'tool_response' && part.response.type === 'function_call';
}

export function isHostedResourcePart(part: DMessageContentFragment['part']): part is DMessageHostedResourcePart {
  return part.pt === 'hosted_resource';
}


/// Helpers - Failure text: what a message says failed, for callers that show or throw it

/** An error part's text, or the plain text of an issue that failed the generation; null for anything else */
export function fragmentFailureText(fragment: Immutable<DMessageFragment>): string | null {
  if (fragment.ft !== 'content') return null;
  const part = fragment.part;
  if (part.pt === 'error') return part.error;
  if (part.pt === 'aix.issue') return aixIssueFails(part.issue) ? aixIssuePlainText(part.issue) : null;
  return null;
}

/** The failure of a message: the issue that failed its generation (the first, on a message joined from several), else the last error part */
export function messageFailureText(fragments: Immutable<DMessageFragment[]>): string | null {
  for (const fragment of fragments)
    if (fragment.ft === 'content' && fragment.part.pt === 'aix.issue' && aixIssueFails(fragment.part.issue))
      return aixIssuePlainText(fragment.part.issue);
  for (let i = fragments.length - 1; i >= 0; i--) {
    const fragment = fragments[i];
    if (fragment.ft === 'content' && fragment.part.pt === 'error')
      return fragment.part.error;
  }
  return null;
}

export function isAnnotationsPart(part: DMessageVoidFragment['part']) {
  return part.pt === 'annotations';
}

export function isModelAuxPart(part: DMessageVoidFragment['part']) {
  return part.pt === 'ma';
}

export function isPlaceholderPart(part: DMessageVoidFragment['part']) {
  return part.pt === 'ph';
}


/// Content Fragments - Creation & Duplication
//
// Creators leave out what they are not given: no key holds `undefined`, which storage (JSON) cannot keep. What a
// creator makes is then deep-equal to its own serialized copy.

export function createTextContentFragment(text: string): DMessageContentFragment {
  return _createContentFragment(_create_Text_Part(text));
}

export function createErrorContentFragment(error: string): DMessageContentFragment {
  return _createContentFragment(_create_Error_Part(error));
}

/** The record is stored as given: built for this generation, never rebuilt */
export function createAixIssueContentFragment(issue: DAixIssue): DMessageContentFragment {
  return _createContentFragment({ pt: 'aix.issue', issue });
}

export function createZyncAssetReferenceContentFragment(assetUuid: ZYNC_Entity.UUID, refSummary: string | undefined, assetType: 'image' | 'audio', legacyImageRefPart?: DMessageZyncAssetReferencePart['_legacyImageRefPart']): DMessageContentFragment {
  return _createContentFragment(createDMessageZyncAssetReferencePart(assetUuid, refSummary, assetType, legacyImageRefPart));
}

export function create_FunctionCallInvocation_ContentFragment(id: string, functionName: string, args: string /*| null*/): DMessageContentFragment {
  return _createContentFragment(_create_FunctionCallInvocation_Part(id, functionName, args));
}

export function create_CodeExecutionInvocation_ContentFragment(id: string, language: string, code: string, author: DMessageToolCodeExecutor): DMessageContentFragment {
  return _createContentFragment(_create_CodeExecutionInvocation_Part(id, language, code, author));
}

export function create_FunctionCallResponse_ContentFragment(id: string, error: boolean | string, name: string, result: string, environment: DMessageToolEnvironment): DMessageContentFragment {
  return _createContentFragment(_create_FunctionCallResponse_Part(id, error, name, result, environment));
}

export function create_CodeExecutionResponse_ContentFragment(id: string, error: boolean | string, result: string, executor: DMessageToolCodeExecutor, environment: DMessageToolEnvironment): DMessageContentFragment {
  return _createContentFragment(_create_CodeExecutionResponse_Part(id, error, result, executor, environment));
}

export function createHostedResourceContentFragment(resource: DMessageHostedResourcePart['resource'], muted?: boolean): DMessageContentFragment {
  return _createContentFragment({ pt: 'hosted_resource', ...(muted && { muted: true }), resource });
}

/** Wire form of a muted URL-referenced media part: the referent survives at ~a dozen tokens, the media isn't re-tokenized. */
export function hostedResourceMutedText(resource: Extract<DMessageHostedResourcePart['resource'], { via: 'url' }>): string {
  return `[${resource.mediaKind} omitted: ${resource.url}]`;
}

function _createContentFragment(part: DMessageContentFragment['part']): DMessageContentFragment {
  return { ft: 'content', fId: agiId('chat-dfragment' /* -content */), part };
}


/// Attachment Fragments - Creation & Duplication

export function createZyncAssetReferenceAttachmentFragment(title: string, caption: string, assetUuid: ZYNC_Entity.UUID, refSummary: string | undefined, assetType: 'image' | 'audio', legacyImageRefPart?: DMessageZyncAssetReferencePart['_legacyImageRefPart']): DMessageAttachmentFragment {
  return _createAttachmentFragment(title, caption, createDMessageZyncAssetReferencePart(assetUuid, refSummary, assetType, legacyImageRefPart), undefined);
}

export function createDocAttachmentFragment(l1Title: string, caption: string, vdt: DMessageDocMimeType, data: DMessageDataInline, ref: string, version: number, meta?: DMessageDocMeta, liveFileId?: LiveFileId): DMessageAttachmentFragment {
  return _createAttachmentFragment(l1Title, caption, _create_Doc_Part(vdt, data, ref, l1Title, version, meta), liveFileId);
}

export function specialContentPartToDocAttachmentFragment(title: string, caption: string, vdt: DMessageDocMimeType, contentPart: DMessageContentFragment['part'], ref: string, docMeta?: DMessageDocMeta): DMessageAttachmentFragment {
  switch (true) {
    case isTextPart(contentPart):
      return createDocAttachmentFragment(title, caption, vdt, createDMessageDataInlineText(contentPart.text, 'text/plain'), ref, 2 /* As we attach our messages, we start from 2 */, docMeta);
    case isZyncAssetReferencePart(contentPart):
      return createZyncAssetReferenceAttachmentFragment(title, caption, contentPart.zUuid, contentPart.zRefSummary?.text, contentPart.assetType, contentPart._legacyImageRefPart);
    default:
      return createDocAttachmentFragment('Error', 'Content to Attachment', vdt, createDMessageDataInlineText(`Conversion of '${contentPart.pt}' is not supported yet.`, 'text/plain'), ref, 1 /* error has no version really */, docMeta);
  }
}

function _createAttachmentFragment(title: string, caption: string, part: DMessageAttachmentFragment['part'], liveFileId: LiveFileId | undefined): DMessageAttachmentFragment {
  return { ft: 'attachment', fId: agiId('chat-dfragment' /* -attachment */), title, caption, created: Date.now(), part, ...(liveFileId && { liveFileId }) };
}


/// Attachment Fragments - Naming
//
// Attachments carry two names with distinct jobs:
// - HUMAN name: what buttons/panes display - resolve it with `attachmentFragmentDocTitle()` (doc parts: l1Title,
//   then the fragment title, then source filename, then ref)
// - LLM name: `part.ref` only - the AIX adapters serialize doc parts as a ```ref ... ``` fenced block,
//   and neither l1Title nor title/caption are sent upstream
// Writers keep the two aligned: creation derives fragment.title == part.l1Title (and a hyphenated ref)
// from the source, and renames go through `attachmentFragmentDocRename()` which updates title, l1Title and ref
// together. `caption` is provenance only ('Pasted', 'From Google Drive', ...), never a name.
// Data at rest predating these rules already has title == l1Title, so reads need no migration.

/**
 * Canonical user-facing name of an attachment fragment - single source of truth for display.
 */
export function attachmentFragmentDocTitle(fragment: DMessageAttachmentFragment, fallback: string = 'Document'): string {
  const docPart = isDocPart(fragment.part) ? fragment.part : undefined;
  return docPart?.l1Title || fragment.title || docPart?.meta?.srcFileName || docPart?.ref || fallback;
}

/**
 * Renames an attachment fragment - pure, preserves fId and all other fields.
 * Doc parts get the full treatment: display title, embedded l1Title, and the LLM-facing ref
 * (hyphenated form, which the model sees as the fence info string of the doc).
 * Note: rename is metadata-only and does not bump the doc version (version tracks content edits).
 */
export function attachmentFragmentDocRename(fragment: DMessageAttachmentFragment, newName: string): DMessageAttachmentFragment {
  const title = newName.replace(/\s+/g, ' ').trim(); // names are single-line
  if (!title) return fragment;
  if (!isDocPart(fragment.part))
    return { ...fragment, title };
  return {
    ...fragment,
    title,
    part: { ...fragment.part, l1Title: title, ref: humanReadableHyphenated(title) },
  };
}


/// Void Fragments - Creation & Duplication

export function createAnnotationsVoidFragment(annotations: DVoidWebCitation[]): DMessageVoidFragment {
  return _createVoidFragment(_create_Annotations_Part(annotations));
}

export function createModelAuxVoidFragment(aType: DVoidModelAuxPart['aType'], aText: string, textSignature?: string, redactedData?: string[]): DMessageVoidFragment {
  return _createVoidFragment(_create_ModelAux_Part(aType, aText, textSignature, redactedData));
}

export function createPlaceholderVoidFragment(placeholderText: string, placeholderType?: DVoidPlaceholderPart['pType'], aixControl?: DVoidPlaceholderPart['aixControl'], opLog?: readonly DVoidPlaceholderMOp[], pDetail?: string, pNoticeKind?: DVoidPlaceholderPart['pNoticeKind'], pNoticeLevel?: DVoidPlaceholderPart['pNoticeLevel']): DMessageVoidFragment {
  return _createVoidFragment(_create_Placeholder_Part(placeholderText, placeholderType, aixControl, opLog, pDetail, pNoticeKind, pNoticeLevel));
}

function _createVoidFragment(part: DMessageVoidFragment['part']): DMessageVoidFragment {
  return { ft: 'void', fId: agiId('chat-dfragment' /* -void */), part };
}


/// Sentinel Fragments - only here to force the typesystem to work

function _createSentinelFragment(): _SentinelFragment {
  return { ft: '_ft_sentinel', fId: agiId('chat-dfragment' /* -_sentinel */) };
}


/** `skipVoid`: a copy made to send again (attach a message, send as a new message) also drops issue parts: they are not content to resend */
export function duplicateDMessageFragments(fragments: Immutable<DMessageFragment[]>, skipVoid: boolean): DMessageFragment[] {
  return (!skipVoid ? fragments : fragments.filter(f => f.ft !== 'void' && !(f.ft === 'content' && f.part.pt === 'aix.issue'))).map(_duplicateFragment);
}

/**
 * Duplicates a fragment with a new ID while preserving content-related metadata:
 * - Preserved: originId, vendorState, mutability
 * - Cleared: fId (new ID), identity (per spec: "removed on duplication (new edit)")
 */
function _duplicateFragment(fragment: Immutable<DMessageFragment>): DMessageFragment {
  switch (fragment.ft) {
    case 'content':
      return _carryMeta(fragment, _createContentFragment(_duplicate_Part(fragment.part)));

    case 'attachment':
      return _carryMeta(fragment, _createAttachmentFragment(fragment.title, fragment.caption, _duplicate_Part(fragment.part), fragment.liveFileId));

    case 'void':
      return _carryMeta(fragment, _createVoidFragment(_duplicate_Part(fragment.part)));

    case '_ft_sentinel':
      return _createSentinelFragment();

    default:
      console.warn('[DEV] _duplicateFragment: Unknown fragment type, will duplicate as Error', { fragment });
      return createErrorContentFragment(`Unknown fragment type '${(fragment as any)?.ft || '(undefined)'}'`);
  }
}

/** Duplication: Preserves optional DMessageFragment metadata from source to target. */
function _carryMeta<T extends DMessageFragment>(source: Readonly<DMessageFragment>, target: T): T {
  // quick-out: sentinels don't have metadata
  if (source.ft === '_ft_sentinel' || target.ft === '_ft_sentinel')
    return target;

  let enriched = target;
  if ('originId' in source && source.originId)
    enriched = { ...enriched, originId: source.originId };

  if ('vendorState' in source && source.vendorState)
    enriched = { ...enriched, vendorState: structuredClone(source.vendorState) };

  return enriched;
}


/// Helpers - Parts Creation & Duplication

function _create_Text_Part(text: string): DMessageTextPart {
  return { pt: 'text', text };
}

function _create_Error_Part(error: string, hint?: DMessageErrorPartHint): DMessageErrorPart {
  return { pt: 'error', error, ...(hint && { hint }) };
}

export function createDMessageZyncAssetReferencePart(zUuid: ZYNC_Entity.UUID, refSummary: string | undefined, assetType: 'image' | 'audio', legacyImageRefPart?: DMessageZyncAssetReferencePart['_legacyImageRefPart']): DMessageZyncAssetReferencePart {
  return {
    pt: 'reference',
    rt: 'zync',
    zType: 'asset',
    zUuid,
    ...(refSummary && { zRefSummary: { pt: 'text', text: ellipsizeMiddle(refSummary, MAX_ZYNC_REFERENCE_SUMMARY_LEN) } }),
    assetType,
    ...(legacyImageRefPart && { _legacyImageRefPart: { ...legacyImageRefPart } }),
  };
}

function _create_Doc_Part(vdt: DMessageDocMimeType, data: DMessageDataInline, ref: string, l1Title: string, version: number, meta?: DMessageDocMeta): DMessageDocPart {
  return { pt: 'doc', vdt, data, ref, l1Title, version, ...(meta && { meta }) };
}

function _create_ImageRef_Part(dataRef: DMessageDataRef, altText?: string, width?: number, height?: number): DMessageImageRefPart {
  return { pt: 'image_ref', dataRef, ...(altText !== undefined ? { altText } : {}), ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}) };
}

function _create_FunctionCallInvocation_Part(id: string, functionName: string, args: string /*| null*/): DMessageToolInvocationPart {
  return { pt: 'tool_invocation', id, invocation: { type: 'function_call', name: functionName, args } };
}

function _create_CodeExecutionInvocation_Part(id: string, language: string, code: string, author: DMessageToolCodeExecutor): DMessageToolInvocationPart {
  return { pt: 'tool_invocation', id, invocation: { type: 'code_execution', language, code, author } };
}

function _create_FunctionCallResponse_Part(id: string, error: boolean | string, name: string, result: string, environment: DMessageToolEnvironment): DMessageToolResponsePart {
  return { pt: 'tool_response', id, error, response: { type: 'function_call', name, result }, environment };
}

function _create_CodeExecutionResponse_Part(id: string, error: boolean | string, result: string, executor: DMessageToolCodeExecutor, environment: DMessageToolEnvironment): DMessageToolResponsePart {
  return { pt: 'tool_response', id, error, response: { type: 'code_execution', result, executor }, environment };
}

export function createDVoidWebCitation(url: string, title: string, refNumber?: number, rangeStartIndex?: number, rangeEndIndex?: number, rangeTextSnippet?: string, pubTs?: number): DVoidWebCitation {
  return {
    type: 'citation', url, title, ...(refNumber !== undefined ? { refNumber } : {}), ...(pubTs !== undefined ? { pubTs } : {}),
    ranges: (rangeStartIndex !== undefined && rangeEndIndex !== undefined) ? [{
      startIndex: rangeStartIndex,
      endIndex: rangeEndIndex,
      ...(rangeTextSnippet ? { textSnippet: rangeTextSnippet } : {}),
    }] : [],
  };
}

function _create_Annotations_Part(annotations: DVoidWebCitation[]): DVoidModelAnnotationsPart {
  return { pt: 'annotations', annotations };
}

function _create_ModelAux_Part(aType: DVoidModelAuxPart['aType'], aText: string, textSignature?: string, redactedData?: Readonly<string[]>): DVoidModelAuxPart {
  return {
    pt: 'ma', aType, aText,
    ...(textSignature !== undefined ? { textSignature } : undefined),
    ...(redactedData ? { redactedData: Array.from(redactedData) /* creates a mutable copy of the array */ } : undefined),
  };
}

function _create_Placeholder_Part(placeholderText: string, pType?: DVoidPlaceholderPart['pType'], aixControl?: DVoidPlaceholderPart['aixControl'], opLog?: readonly DVoidPlaceholderMOp[], pDetail?: string, pNoticeKind?: DVoidPlaceholderPart['pNoticeKind'], pNoticeLevel?: DVoidPlaceholderPart['pNoticeLevel']): DVoidPlaceholderPart {
  return { pt: 'ph', pText: placeholderText, ...(pDetail ? { pDetail } : undefined), ...(pType ? { pType } : undefined), ...(pNoticeKind ? { pNoticeKind } : undefined), ...(pNoticeLevel ? { pNoticeLevel } : undefined), ...(opLog ? { opLog: opLog.map(e => ({ ...e })) } : undefined), ...(aixControl ? { aixControl: { ...aixControl } } : undefined) };
}

function _create_Sentinel_Part(): _SentinelPart {
  return { pt: '_pt_sentinel' };
}

function _duplicate_Part<TPart extends (DMessageContentFragment | DMessageAttachmentFragment | DMessageVoidFragment)['part']>(part: Immutable<TPart>): TPart {
  const pt = part.pt;
  switch (pt) {
    case 'doc':
      const newDocVersion = Number(part.version ?? 1); // we don't increase the version on duplication (not sure we should?)
      return _create_Doc_Part(part.vdt, _duplicate_InlineData(part.data), part.ref, part.l1Title, newDocVersion, part.meta ? { ...part.meta } : undefined) as TPart;

    case 'error':
      return _create_Error_Part(part.error, part.hint) as TPart;

    case 'aix.issue':
      return structuredClone(part) as TPart; // verbatim: never rebuilt by field list

    case 'reference':
      const rt = part.rt;
      switch (rt) {
        case 'zync':
          switch (part.zType) {
            case 'asset':
              // Zync Asset Reference: new fragment, with the exact same reference (and fallback, if still in the migration period)
              return createDMessageZyncAssetReferencePart(part.zUuid, part.zRefSummary?.text, part.assetType, part._legacyImageRefPart ? { ...part._legacyImageRefPart } : undefined) as TPart;

            default:
              const _exhaustiveCheck: never = part.zType;
              console.warn(`[DEV] _duplicate_Part: Unsupported zync reference type '${part.zType}', using fallback`, { part });
              return structuredClone(part) as TPart; // fallback to structured clone for unknown parts
          }
        case '_sentinel':
          break; // nothing to do here - this is a sentinel type
        default:
          const _exhaustiveCheck: never = rt;
          console.warn(`[DEV] _duplicate_Part: Unsupported reference type '${rt}', using fallback`, { part });
      }
      return structuredClone(part) as TPart;

    case 'image_ref':
      return _create_ImageRef_Part(_duplicate_DataReference(part.dataRef), part.altText, part.width, part.height) as TPart;

    case 'annotations':
      const annotationsDeepCopy = part.annotations.map(citation => ({
        ...citation,
        ranges: citation.ranges.map(range => ({
          ...range,
        })),
      }));
      return _create_Annotations_Part(annotationsDeepCopy) as TPart;

    case 'ma':
      return _create_ModelAux_Part(part.aType, part.aText, part.textSignature, part.redactedData) as TPart;

    case 'ph':
      return _create_Placeholder_Part(part.pText, part.pType, part.aixControl, part.opLog, part.pDetail, part.pNoticeKind, part.pNoticeLevel) as TPart;

    case 'text':
      return _create_Text_Part(part.text) as TPart;

    case 'tool_invocation':
      return part.invocation.type === 'function_call'
        ? _create_FunctionCallInvocation_Part(part.id, part.invocation.name, part.invocation.args) as TPart
        : _create_CodeExecutionInvocation_Part(part.id, part.invocation.language, part.invocation.code, part.invocation.author) as TPart;

    case 'tool_response':
      return part.response.type === 'function_call'
        ? _create_FunctionCallResponse_Part(part.id, part.error, part.response.name, part.response.result, part.environment) as TPart
        : _create_CodeExecutionResponse_Part(part.id, part.error, part.response.result, part.response.executor, part.environment) as TPart;

    case 'hosted_resource':
      return { pt: 'hosted_resource', ...(part.muted && { muted: true }), resource: { ...part.resource } } as TPart;

    case '_pt_sentinel':
      return _create_Sentinel_Part() as TPart;

    default:
      const _exhaustiveCheck: never = pt;

      // console.warn('[DEV] _duplicate_Part: Unknown part type, will duplicate as Error', { part });
      // return _create_Error_Part(`Unknown part type '${(part as any)?.pt || '(undefined)'}'`) as TPart;

      // unexpected case: if we are here, the best to do is probably to return a clone of the part, as returning
      // nothing would corrupt the Fragment
      return structuredClone(part) as TPart; // fallback to structured clone for unknown parts
  }
}


/// Helpers - Data Reference Creation & Duplication

/**
 * Document View Mimetype - 3 uses:
 * - DMessageDocPart.vdt: the visual interpretation of the document (the mimetype of data is in .data.mimeType)
 * - AixWire_Parts.DocPart_schema: gives extra semantic meaning to the Doc part (in conjunction with DMessageDocMeta)
 * - used at rest, and in flight - be very careful not to change anything
 */
export const DVMimeType = {
  VndAgiCode: 'application/vnd.agi.code',
  VndAgiOcr: 'application/vnd.agi.ocr',
  TextPlain: 'text/plain',
} as const;

export function createDMessageDataInlineText(text: string, mimeType?: string): DMessageDataInline {
  return { idt: 'text', text, ...(mimeType !== undefined ? { mimeType } : {}) };
}

function _duplicate_InlineData(data: Immutable<DMessageDataInline>): DMessageDataInline {
  switch (data.idt) {
    case 'text':
      return createDMessageDataInlineText(data.text, data.mimeType);

    // case 'base64':
    //   return createDMessageDataInlineBase64(data.base64);
  }
}

export function createDMessageDataRefDBlob(dblobAssetId: DBlobAssetId, mimeType: string, bytesSize: number): Extract<DMessageDataRef, { reftype: 'dblob' }> {
  return { reftype: 'dblob', dblobAssetId: dblobAssetId, mimeType, bytesSize };
}

function _createDMessageDataRefUrl(url: string): Extract<DMessageDataRef, { reftype: 'url' }> {
  return { reftype: 'url', url };
}

function _duplicate_DataReference(ref: Immutable<DMessageDataRef>): DMessageDataRef {
  switch (ref.reftype) {
    case 'dblob':
      return createDMessageDataRefDBlob(ref.dblobAssetId, ref.mimeType, ref.bytesSize);

    case 'url':
      return _createDMessageDataRefUrl(ref.url);
  }
}


/// Editor Helpers - Fragment Editing

/** Sets the originId on a single fragment (mutates in place). */
export function fragmentSetOriginId<T extends DMessageContentFragment | DMessageAttachmentFragment | DMessageVoidFragment>(fragment: T, originId: DMessageContentFragment['originId']): T {
  fragment.originId = originId;
  return fragment;
}

/** Creates a new array of fragments with a specific originId assigned to each. */
export function fragmentsSetOriginId(fragments: ReadonlyArray<Readonly<DMessageFragment>>, originId: DMessageContentFragment['originId']): Readonly<DMessageFragment>[] {

  // shallow copy if empty or no originId
  if (!fragments.length || !originId) return [...fragments];

  // shallow-copy + set origin
  return fragments.map(fragment => ({ ...fragment, originId: originId }));
}

/** True when no actor stamped an originId - in user messages, the fragments the user authored. */
export function isUnstampedFragment(fragment: Immutable<DMessageFragment>): boolean {
  return !('originId' in fragment && fragment.originId);
}

/** Moves only the listed fragments, into the slots they held; the rest keep theirs. A stale list changes nothing. */
export function reorderFragmentsInSlots<T extends Pick<DMessageFragment, 'fId'>>(fragments: ReadonlyArray<T>, orderedIds: ReadonlyArray<DMessageFragmentId>): ReadonlyArray<T> {
  const byId = new Map(fragments.map(fragment => [fragment.fId, fragment] as const));
  const ordered = orderedIds.flatMap(id => byId.get(id) ?? []);
  if (ordered.length !== orderedIds.length || new Set(orderedIds).size !== orderedIds.length) return fragments;
  let next = 0;
  return fragments.map(fragment => orderedIds.includes(fragment.fId) ? ordered[next++] : fragment);
}

export function splitFragmentsByType(fragments: DMessageFragment[]) {
  // display grouping lives in cmRenderTree.build.ts
  return fragments.reduce((acc, frag) => {
    if (isContentFragment(frag))
      acc.contentFragments.push(frag);
    else if (isAttachmentFragment(frag))
      acc.attachmentFragments.push(frag);
    else if (isVoidFragment(frag))
      acc.voidFragments.push(frag);
    else
      console.warn('[DEV] splitFragmentsByType: Unexpected fragment type:', frag.ft);
    return acc;
  }, {
    contentFragments: [] as DMessageContentFragment[],
    attachmentFragments: [] as DMessageAttachmentFragment[],
    voidFragments: [] as DMessageVoidFragment[],
  });
}

export function filterDocAttachmentFragments(fragments: DMessageAttachmentFragment[]) {
  return fragments.filter(fragment => isDocPart(fragment.part));
}


/**
 * Clears vendor reasoning-continuity sidecars (Gemini `thoughtSignature`, Responses-vendor `reasoningItem`:
 * metaai, openai, sakanaai, xai) from a fragment's `vendorState`. Use when crossing a context boundary where the original model's
 * reasoning context is no longer meaningful (e.g. N rays → one merger). NOT for same-model continuation.
 */
export function fragmentDropReasoningContinuity<T extends DMessageFragment>(fragment: T): T {
  if (!('vendorState' in fragment) || !fragment.vendorState) return fragment;
  const { gemini: _g, metaai: _m, openai: _o, sakanaai: _s, xai: _x, ...rest } = fragment.vendorState;
  if (!_g && !_m && !_o && !_s && !_x) return fragment;
  const { vendorState: _vs, ...withoutVendorState } = fragment;
  return (Object.keys(rest).length > 0
      ? { ...withoutVendorState, vendorState: rest as DMessageFragmentVendorState }
      : withoutVendorState
  ) as T;
}

/**
 * Updates a fragment with the edited text, ensuring the fragment retains its type and structure.
 * @returns A new fragment with the edited text applied or null if the fragment type isn't handled.
 */
export function updateFragmentWithEditedText(fragment: DMessageContentFragment, editedText: string): DMessageContentFragment | null;
export function updateFragmentWithEditedText(fragment: DMessageAttachmentFragment, editedText: string): DMessageAttachmentFragment | null;
export function updateFragmentWithEditedText(fragment: DMessageFragment, editedText: string): DMessageFragment | null;
export function updateFragmentWithEditedText(
  fragment: DMessageFragment,
  editedText: string,
): DMessageFragment | null {

  // NOTE: we transfer the responsibility of this to the caller
  // if (editedText.length === 0) {
  //   // If the edited text is empty, we may choose to delete the fragment (depending on the caller's logic)
  //   return null;
  // }

  if (isContentFragment(fragment)) {
    const { fId, part, originId, vendorState } = fragment;
    // An edit keeps the fragment's identity and its vendor state. A Gemini signature kept on edited text or on an edited
    // call is accepted (measured 2026-12-09), and a call that lost its signature is a 400 while its turn is open
    const preserveId = { fId, ...(originId && { originId }), ...(vendorState && { vendorState }) } as const;

    const pt = part.pt;
    switch (pt) {

      case 'text':
        // Create a new text content fragment with the same fId and the edited text
        const newText = createTextContentFragment(editedText);
        return { ...newText, ...preserveId };

      case 'error':
        const newError = createErrorContentFragment(editedText);
        return { ...newError, ...preserveId };

      case 'reference':
        // For content reference fragments, there's no text to edit
        return null;

      case 'tool_invocation':
        if (part.invocation.type === 'function_call') {
          // Create a new tool invocation fragment with the edited args
          const newFragment = create_FunctionCallInvocation_ContentFragment(
            part.id, // Keep same id
            part.invocation.name,
            editedText, // args (if empty, it calls the funciton without params)
          );
          return { ...newFragment, ...preserveId };
        } else if (part.invocation.type === 'code_execution') {
          const newFragment = create_CodeExecutionInvocation_ContentFragment(
            part.id, // Keep same id
            part.invocation.language,
            editedText, // code
            part.invocation.author,
          );
          return { ...newFragment, ...preserveId };
        }
        break;

      case 'tool_response':
        if (part.error) {
          // Update the error field in 'tool_response' part
          const newPart = {
            ...part,
            error: editedText,
          };
          return { ...fragment, part: newPart };
        } else {
          // Update the result field in 'tool_response' part
          const response = part.response;
          if (response.type === 'function_call') {
            const newFragment = create_FunctionCallResponse_ContentFragment(
              part.id,
              part.error,
              response.name,
              editedText, // result
              part.environment,
            );
            return { ...newFragment, ...preserveId };
          } else if (response.type === 'code_execution') {
            const newFragment = create_CodeExecutionResponse_ContentFragment(
              part.id,
              part.error,
              editedText, // result
              response.executor,
              part.environment,
            );
            return { ...newFragment, ...preserveId };
          }
        }
        break;

      case 'image_ref':
      case 'hosted_resource':
      case 'aix.issue': // a record: deleted, never rewritten
      case '_pt_sentinel':
        // nothing to do here - not editable
        break;

      default:
        const _exhaustiveCheck: never = pt;
        break;
    }
  } else if (isAttachmentFragment(fragment)) {
    const { fId, part, title, caption, liveFileId, originId } = fragment;
    const preserveId = { fId, ...(originId && { originId }) } as const;

    const pt = part.pt;
    switch (pt) {
      case 'doc':
        // Create a new doc attachment fragment with the edited text
        const newDataInline: DMessageDataInline = createDMessageDataInlineText(
          editedText,
          part.data.mimeType,
        );
        const newDocFragment = createDocAttachmentFragment(
          part.l1Title || title,
          caption,
          part.vdt,
          newDataInline,
          part.ref,
          Number(part.version ?? 1) + 1, // Increment version as this has been edited - note: we could have used ?? to be more correct, but || is safer
          part.meta,
          liveFileId,
        );
        return { ...newDocFragment, ...preserveId };
      case 'reference':
      case 'image_ref':
      case '_pt_sentinel':
        // nothing to do here, as these parts are not editable in the same way
        break;
      default:
        const _exhaustiveCheck: never = pt;
        break;
    }
    // Handle other attachment parts if needed
  }

  // Return null if the fragment type is not handled
  return null;
}

export function editTextPartsInline(fragments: DMessageFragment[], editText: (text: string, idx: number) => string): void {
  fragments.forEach((fragment, idx) => {
    if (isTextContentFragment(fragment))
      fragment.part.text = editText(fragment.part.text, idx);
  });
}

export function prependTextPartsInline(fragments: DMessageFragment[], textPrefix: string): void {
  for (const fragment of fragments) {
    if (!isTextContentFragment(fragment))
      continue;
    fragment.part.text = textPrefix + ' ' + fragment.part.text;
    return;
  }
  fragments.unshift(createTextContentFragment(textPrefix));
}
