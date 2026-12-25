import { escapeXml } from '~/server/wire';

import type { AixAPIChatGenerate_Request, AixMessages_ChatMessage, AixMessages_SystemMessage, AixMessages_UserMessage, AixParts_DocPart, AixParts_MediaUrlPart, AixParts_MetaInReferenceToPart } from '../../../api/aix.wiretypes';


// types of AixMessages_SystemMessage contents that trigger a 'cut point' from system to user message
const DEFAULT_SPILL_PART_TYPES: AixMessages_SystemMessage['parts'][number]['pt'][] = [
  'inline_image', // images cannot be in system messages
] as const;


/**
 * Anti-wedge stub for a tool call that has no result in the history (see the cat-1 rule in
 * kb/modules/AIX-stateless-roundtrip-retention.md: all providers accept any string here).
 *
 * A tool call left unanswered in stored history is a hard 400 on Anthropic, OpenAI (both dialects)
 * and Gemini, and it repeats on every later turn - the conversation is bricked until the offending
 * message is deleted. Each adapter runs an interior-orphan pass over its own wire shape and pairs
 * the missing results with this text; the trailing (in-flight) tool call is never paired.
 * A pairing is logged at info level: the request is repaired, and one stored orphan logs on every
 * later request of its conversation.
 */
export const AIX_MISSING_TOOL_RESULT_TEXT = '[result omitted]';

/**
 * Steering hint for a forced tool call (tools policy 'any') that an adapter sends as 'auto', where the vendor rejects or
 * mishandles the forced choice. Appended to the system instructions, it keeps the forced-call callers
 * (aix.client.fromSimpleFunction) calling instead of answering in text.
 */
export const AIX_FORCED_TOOLS_HINT_TEXT = 'IMPORTANT: You MUST respond by calling one of the provided tools. Do not respond with text.';


/** Text of a tool result as sent upstream: a failed call keeps its error in front of the output. */
export function aixToolResponseText(part: { error?: boolean | string, response: { result: string } }): string {
  const toolErrorPrefix = part.error ? (typeof part.error === 'string' ? `[ERROR] ${part.error} - ` : '[ERROR] ') : '';
  return toolErrorPrefix + part.response.result;
}

/** FNV-1a 32-bit hex digest - tiny, deterministic, edge-safe; for short stable wire ids derived from longer ones. */
export function aixFnv1aHex(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}


/**
 * CGR Server-side approximate Helper
 * Finds a cut point (if any) in the system message to move everything after it to a user message.
 */
export function aixSpillSystemToUser(chatGenerate: AixAPIChatGenerate_Request, aixSpillPartTypes: AixMessages_SystemMessage['parts'][number]['pt'][] = DEFAULT_SPILL_PART_TYPES): AixAPIChatGenerate_Request & { systemSplit: boolean } {
  let systemSplit = false;
  let { systemMessage, chatSequence } = chatGenerate;

  // check if splittable
  if (systemMessage?.parts.length) {
    const splitIndex = systemMessage.parts.findIndex((p) => aixSpillPartTypes.includes(p.pt));
    if (splitIndex >= 0) {
      // perform the split
      const partsPreSplit = systemMessage.parts.slice(0, splitIndex);
      const partsPostSplit = systemMessage.parts.slice(splitIndex);

      // system message keeps the first part
      systemMessage = {
        ...systemMessage,
        parts: partsPreSplit,
      };

      // user message gets the rest
      const userSynthMessage: AixMessages_UserMessage & { _FLUSH: true } = {
        role: 'user',
        parts: partsPostSplit,
        _FLUSH: true, // make sure we finalize this part; this is a bit of a hack
      };
      chatSequence = [userSynthMessage, ...chatSequence];
      systemSplit = true;
    }
  }

  return {
    ...chatGenerate,
    systemMessage,
    chatSequence: chatSequence,
    systemSplit,
  };
}

export function aixSpillShallFlush(message: AixMessages_ChatMessage): boolean {
  return '_FLUSH' in message && !!message._FLUSH;
}


// Approximate conversions - alternative approaches should be tried until we find the best one

export function approxDocPart_To_String({ ref, data }: AixParts_DocPart /*, wrapFormat?: 'markdown-code'*/): string {
  // NOTE: Consider a better representation here
  //
  // We use the 'legacy' markdown encoding, but we may consider:
  //  - '<doc id='ref' title='title' version='version'>\n...\n</doc>'
  //  - ```doc id='ref' title='title' version='version'\n...\n```
  //  - # Title [id='ref' version='version']\n...\n
  //  - ...more ideas...
  //
  return '```' + (ref || '') + '\n' + data.text + '\n```\n';
}

/**
 * Text degradation for URL-referenced media on dialects without native video input.
 * Honest by design: tells the model a video was attached and that it cannot watch it,
 * so multi-model runs (Beam) don't fail and don't hallucinate having seen it.
 */
export function approxMediaUrlPart_To_String({ url, mediaKind }: AixParts_MediaUrlPart): string {
  return `[Attached ${mediaKind}: ${url} - this model cannot watch it; only the URL is visible]`;
}

/**
 * A stored code cell (vendor-run code and its results) as one text block, for targets that cannot replay it natively:
 * the code fenced in its own language, then each result. Never an undeclared tool call, which models distrust.
 * `code` is null for a result stored without its code.
 */
export function approxCodeCell_To_String(code: string | null, language: string | undefined, results: readonly { result: string, error?: boolean | string }[]): string {
  const lines = ['[code execution]'];
  if (code !== null)
    lines.push('```' + (language || '').toLowerCase(), code, '```');
  for (const { result, error } of results)
    lines.push(!error ? 'output:' : typeof error === 'string' ? `error (${error}):` : 'error:', result);
  if (!results.length)
    lines.push('output: not received');
  return lines.join('\n');
}

export function approxInReferenceTo_To_XMLString(irt: AixParts_MetaInReferenceToPart): string | null {
  const refs = irt.referTo.map(r => escapeXml(r.mText));
  if (!refs.length)
    return null; // `<context>User provides no specific references</context>`;
  return refs.length === 1
    ? `<context>User refers to this in particular:<ref>${refs[0]}</ref></context>`
    : `<context>User refers to ${refs.length} items:<ref>${refs.join('</ref><ref>')}</ref></context>`;
}