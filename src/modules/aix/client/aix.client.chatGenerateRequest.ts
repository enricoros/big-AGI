import type { Immutable } from '~/common/types/immutable.types';
import { findLastUserPromptFragment } from '~/common/stores/chat/chat.fragment-order';
import { getImageAsset } from '~/common/stores/blob/dblobs-portability';

import { DLLM, LLM_IF_ANT_PromptCaching, LLM_IF_HOTFIX_NoStream, LLM_IF_HOTFIX_NoWebP, LLM_IF_HOTFIX_StripImages, LLM_IF_HOTFIX_StripSys0, LLM_IF_HOTFIX_Sys0ToUsr0 } from '~/common/stores/llms/llms.types';
import { DMessage, DMessageRole, DMetaReferenceItem, MESSAGE_FLAG_AIX_SKIP, MESSAGE_FLAG_VND_ANT_CACHE_AUTO, MESSAGE_FLAG_VND_ANT_CACHE_USER, messageHasUserFlag } from '~/common/stores/chat/chat.message';
import { DMessageFragment, DMessageFragmentVendorState, DMessageImageRefPart, DMessageZyncAssetReferencePart, hostedResourceMutedText, isContentOrAttachmentFragment, isImagePart, isToolResponseFunctionCallPart, isUnstampedFragment, isVoidThinkingFragment } from '~/common/stores/chat/chat.fragments';
import { Is } from '~/common/util/pwaUtils';
import { convert_Base64WithMimeType_To_Blob, convert_Blob_To_Base64 } from '~/common/util/blobUtils';
import { imageBlobConvertType, imageBlobResizeIfNeeded, LLMImageResizeMode } from '~/common/util/imageUtils';

// NOTE: pay particular attention to the "import type", as this is importing from the server-side Zod definitions
import type { AixAPIChatGenerate_Request, AixMessages_ModelMessage, AixMessages_UserMessage, AixParts_InlineImagePart, AixParts_MetaCacheControl, AixParts_MetaInReferenceToPart, AixParts_ModelAuxPart } from '../server/api/aix.wiretypes';
import { AixWire_Vendors } from '../server/api/aix.wiretypes';
import { aixIssueReplayText } from '../shared/aix.issues.policy';

// TODO: remove console messages to zero, or replace with throws or something


// configuration
const MODEL_IMAGE_RESCALE_MIMETYPE = !Is.Browser.Safari ? 'image/webp' : 'image/jpeg';
const MODEL_IMAGE_RESCALE_QUALITY = 0.90;
const AIX_WIRE_IMAGE_MIMETYPES: string[] = ['image/jpeg', 'image/png', 'image/webp']; // keep in sync with InlineImagePart_schema (aix.wiretypes.ts)
const IGNORE_CGR_NO_IMAGE_DEREFERENCE = true; // set to false to raise an exception, otherwise the CGR will continue skipping the part
const AUTO_SYSTEM_IMAGES_INDEX = true; // set to false to disable the small index of images (in system instruction)
// A Gemini image model signs an image answer with thought signatures that carry the picture: 2-4 MB per 1K image, on the image
// part and at times partly on the text before it. Ordinary signatures are under 10 KB
const GEMINI_PICTURE_SIGNATURE_MIN_LENGTH = 100_000;


// AIX <> Simple Text API helpers

/**
 * The simplest text-only inputs for aixChatGenerateContent_DMessage.
 */
export type AixChatGenerate_TextMessages = {
  role: 'user' | 'model';
  text: string;
}[];

export function aixCGR_FromSimpleText(systemInstruction: null | string, messages: AixChatGenerate_TextMessages): AixAPIChatGenerate_Request {
  return {
    systemMessage: systemInstruction === null ? null : aixCGR_SystemMessageText(systemInstruction),
    chatSequence: messages.map(m => {
      switch (m.role) {
        case 'user':
          return aixCGR_UserMessageText(m.text);
        case 'model':
          return aixCGR_ModelMessageText(m.text);
      }
    }),
  };
}

export function aixCGR_SystemMessageText(text: string) {
  return { parts: [aixCGRTextPart(text)] };
}

export function aixCGR_UserMessageText(text: string): AixMessages_UserMessage {
  return { role: 'user', parts: [aixCGRTextPart(text)] };
}

function aixCGR_ModelMessageText(text: string): AixMessages_ModelMessage {
  return { role: 'model', parts: [aixCGRTextPart(text)] };
}

function aixCGRTextPart(text: string) {
  return { pt: 'text' as const, text };
}


//
// AIX <> Chat Messages API helpers
//


export async function aixCGR_SystemMessage_FromDMessageOrThrow(
  systemInstruction: null | Pick<Immutable<DMessage>, 'fragments' | 'metadata' | 'userFlags'>,
): Promise<AixAPIChatGenerate_Request['systemMessage']> {

  // quick bypass for no message
  if (!systemInstruction)
    return null;

  // create the system instruction
  const sm: AixAPIChatGenerate_Request['systemMessage'] = {
    parts: [],
  };

  // collect image description texts during conversion
  const imageDescriptionTexts: string[] = [];

  // process fragments of the system instruction
  for (const sFragment of systemInstruction.fragments) {
    switch (sFragment.ft) {

      // Content Fragments - system has [ Text: the good old system instruction ]
      case 'content':
        switch (sFragment.part.pt) {
          // text parts are copied as-is
          case 'text':
            sm.parts.push(sFragment.part);
            break;

          default:
            const _exhaustiveCheck: never = sFragment.part;
          // noinspection FallThroughInSwitchStatementJS
          case 'reference':
          case 'image_ref':
          case 'tool_invocation':
          case 'tool_response':
          case 'hosted_resource':
          case 'error':
          case 'aix.issue':
          case '_pt_sentinel':
            console.warn('[DEV] aixCGR_systemMessageFromInstruction: unexpected System Content fragment', { sFragment });
            break;
        }
        break;

      // Attachment Fragments - system has [ Doc: document attachments, such as files, etf., Reference: to Zync parts, including Image which is the only one supported, ... ]
      case 'attachment':
        switch (sFragment.part.pt) {
          // doc parts are copied as-is
          case 'doc':
            sm.parts.push(sFragment.part);
            break;

          // reference: image parts are supported
          case 'reference':
            const refPart = sFragment.part;
            const refPartRt = refPart.rt;
            switch (refPartRt) {
              case 'zync':
                const zt = refPart.zType;
                switch (zt) {
                  case 'asset':
                    const at = refPart.assetType;
                    switch (at) {
                      case 'audio':
                        // dereference the Zync Audio Asset, converting it to an inline buffer
                        throw new Error('[DEV] audio assets from the user are not supported yet');

                      case 'image':
                        // dereference the Zync Image Asset, converting it to an inline image
                        const resizeMode = false; // keep the image as-is, do not diminish quality; as any resize was done at the Persona edit time
                        try {
                          sm.parts.push(await aixConvertZyncImageAssetRefToInlineImageOrThrow(refPart, resizeMode));

                          // NOTE: we SHALL make this more generic, but it's okay for the time being
                          if (AUTO_SYSTEM_IMAGES_INDEX) {
                            // Generate description text using pure function
                            const title = sFragment?.ft === 'attachment' ? sFragment.title : undefined;
                            // const caption = sFragment?.ft === 'attachment' ? sFragment.caption : undefined;
                            const altText = refPart.zRefSummary?.text || refPart._legacyImageRefPart?.altText;
                            let width = refPart._legacyImageRefPart?.width;
                            let height = refPart._legacyImageRefPart?.height;
                            let prompt: string | undefined;
                            let author: string | undefined;

                            // Try to get additional metadata from the image asset
                            try {
                              if (refPart._legacyImageRefPart) {
                                const dataRef = refPart._legacyImageRefPart.dataRef;
                                if (dataRef.reftype === 'dblob' && 'dblobAssetId' in dataRef) {
                                  const imageAsset = await getImageAsset(dataRef.dblobAssetId);
                                  if (imageAsset) {
                                    width = imageAsset.metadata.width;
                                    height = imageAsset.metadata.height;
                                    author = imageAsset.metadata.author;
                                    // Extract info from origin
                                    if (imageAsset.origin.ot === 'generated') {
                                      prompt = imageAsset.origin.prompt;
                                      author = imageAsset.origin.generatorName;
                                    }
                                  }
                                }
                              }
                            } catch {
                              // Continue without additional metadata if asset fetch fails
                            }

                            // Build description text inline
                            const parts: string[] = [];
                            parts.push(title || 'Image');
                            if (width && height) parts.push(`(${width}×${height})`);
                            if (altText && altText !== title) parts.push(`- ${altText}`);
                            if (prompt) {
                              parts.push(`- Generated from: "${prompt}"`);
                              if (author) parts.push(`by ${author}`);
                            } else if (author) parts.push(`- Author: ${author}`);
                            // if (caption && caption !== altText) parts.push(`- ${caption}`);
                            const descriptionText = parts.join(' ');
                            imageDescriptionTexts.push(descriptionText);
                          }

                        } catch (error: any) {
                          if (IGNORE_CGR_NO_IMAGE_DEREFERENCE)
                            console.warn(`Zync asset reference from the system instruction missing in the chat generation request because: ${error?.message || error?.toString() || 'Unknown error'} - continuing without`);
                          else throw error;
                        }
                        break;

                      default:
                        const _exhaustiveCheck: never = at;
                        console.warn('[DEV] aixCGR_systemMessageFromInstruction: unexpected System Reference fragment Asset type', at);
                        break;
                    }
                    break;

                  default:
                    const _exhaustiveCheck: never = zt;
                    break;
                }
                break;

              default:
                const _exhaustiveCheck: never = refPartRt;
              // noinspection FallThroughInSwitchStatementJS
              case '_sentinel':
                console.warn('[DEV] aixCGR_systemMessageFromInstruction: unexpected System Reference fragment', { sFragment });
                break;
            }
            break;

          default:
            const _exhaustiveCheck: never = sFragment.part;
          // noinspection FallThroughInSwitchStatementJS
          case 'image_ref':
          case '_pt_sentinel':
            console.warn('[DEV] aixCGR_systemMessageFromInstruction: unexpected System Attachment fragment', { sFragment });
            break;
        }
        break;

      default:
        const _exhaustiveCheck: never = sFragment;
      // noinspection FallThroughInSwitchStatementJS
      case 'void':
      case '_ft_sentinel':
        console.warn('[DEV] aixCGR_systemMessageFromInstruction: unexpected System Fragment type', { sFragment });
        break;
    }
  }

  // Add rich image descriptions if there are images that will be spilled over
  if (AUTO_SYSTEM_IMAGES_INDEX && imageDescriptionTexts.length > 0) {
    const firstImageIndex = sm.parts.findIndex(part => part.pt === 'inline_image');
    if (firstImageIndex >= 0) {
      const enHeading = imageDescriptionTexts.length === 1
        ? 'Note: There is 1 image attached to this system instruction that will appear in the following user message:'
        : `Note: There are ${imageDescriptionTexts.length} images attached to this system instruction that will appear in the following user message:`;
      const indexText = [enHeading, ...imageDescriptionTexts].join('\n - ');

      // Insert the descriptive text before the first image
      sm.parts.splice(firstImageIndex, 0, { pt: 'text', text: indexText });
    }
  }

  // (on System message) handle the ant-cache-prompt user/auto flags
  const mHasAntCacheFlag = messageHasUserFlag(systemInstruction, MESSAGE_FLAG_VND_ANT_CACHE_AUTO) || messageHasUserFlag(systemInstruction, MESSAGE_FLAG_VND_ANT_CACHE_USER);
  if (mHasAntCacheFlag
    && sm.parts.length > 0 // added this to avoid settings a cache control on an empty system message
  )
    sm.parts.push(_clientCreateAixMetaCacheControlPart('anthropic-ephemeral'));

  return sm;
}


/**
 * How the images the assistant made go back to the model.
 * - 'plain', for every model but the Gemini image models: as images to look at, the last assistant message's as they are
 *   (reduced when large) and older ones at 512px, without the Gemini thought signatures that carry a picture. A text Gemini
 *   model answers HTTP 400 to those of Pro and Nano Banana 2.1.
 * - 'gemini-latest-signed': a Gemini image model continues from its latest image answer alone. That answer goes back with
 *   its thought signatures and its image at 512px, as the signature is the picture; an image without one (made by another
 *   model) goes whole instead. Older image answers are left out, text included.
 *
 * Measured 2026-12-09, 5 and 7 turn edit chats on Nano Banana 3, 2.1, 2, 2 Lite and Pro, judged by whether every edit is in
 * the last image. Every answer signed: all edits kept, and the request grows 2-4 MB per image (10-18 MB at turn 5). Older
 * images sent along unsigned: Nano Banana 2 and Pro edit from an older picture. Only their text sent along: Pro and 2 Lite
 * at times stop drawing. Nothing signed: Pro stops drawing once it has answered in text. The latest alone: as good as
 * every answer signed, at 2-4 MB flat.
 */
export type AixCGR_AssistantImages = 'plain' | 'gemini-latest-signed';

export async function aixCGR_ChatSequence_FromDMessagesOrThrow(
  messageSequenceWithoutSystem: Readonly<Pick<Immutable<DMessage>, 'role' | 'fragments' | 'metadata' | 'userFlags'>[]>, // Note: adding the "Pick" to show the low requirement from the DMessage type, as we'll move to simpler APIs soon
  assistantImages: AixCGR_AssistantImages = 'plain',
  // _assemblyMode: 'complete' = 'complete',
): Promise<AixAPIChatGenerate_Request['chatSequence']> {

  // if the user has marked messages for exclusion, we skip them
  messageSequenceWithoutSystem = messageSequenceWithoutSystem.filter(m => !messageHasUserFlag(m, MESSAGE_FLAG_AIX_SKIP));

  const lastAssistantMessageIndex = messageSequenceWithoutSystem.findLastIndex(m => m.role === 'assistant');

  // the one image answer a Gemini image model gets back, signed: -1 when 'plain', or when there is none
  const signedImageAnswerIndex = assistantImages !== 'gemini-latest-signed' ? -1
    : messageSequenceWithoutSystem.findLastIndex(_isAssistantImageAnswer);

  // the size an image of the assistant goes back at - see AixCGR_AssistantImages
  const assistantImageResizeMode = (messageIndex: number, imageSize: number, isSigned: boolean): LLMImageResizeMode | false =>
    messageIndex === signedImageAnswerIndex ? (isSigned ? 'openai-low-res' : 'google')
      : messageIndex !== lastAssistantMessageIndex ? 'openai-low-res'
        : imageSize > 400_000 ? 'openai-high-res' : false;

  // reduce history
  // NOTE: we used to have a "systemMessage" here, but we're moving to a more strict API with separate processing of it;
  //       - as such we now 'throw' if a system message is found (on dev mode, and just warn in production).
  //       - still, we keep the full reducer as a 'AixCGR_FromDmessages' type, in case we need more complex reductions in the future
  const cgr = await messageSequenceWithoutSystem.reduce(async (accPromise, m, _index): Promise<AixAPIChatGenerate_Request> => {
    const acc = await accPromise;

    // (on any User/Assistant messages) check the ant-cache-prompt user/auto flags
    const mHasAntCacheFlag = messageHasUserFlag(m, MESSAGE_FLAG_VND_ANT_CACHE_AUTO) || messageHasUserFlag(m, MESSAGE_FLAG_VND_ANT_CACHE_USER);

    // in the new version we handle all parts and only expect User and Assistant DMessages - as the System has been handled separately
    const dMessageRole: DMessageRole = m.role;
    if (dMessageRole === 'user') {

      const dMessageUserFragments = m.fragments;
      let inReferenceToInsertIndex = 0;
      const lastPromptFragmentId = findLastUserPromptFragment(dMessageUserFragments)?.fId;
      const aixChatMessageUser = await dMessageUserFragments.reduce(async (uMsgPromise, uFragment: DMessageFragment) => {

        const uMsg = await uMsgPromise;
        if (!isContentOrAttachmentFragment(uFragment) || uFragment.part.pt === '_pt_sentinel')
          return uMsg;

        switch (uFragment.part.pt) {
          case 'text':
            uMsg.parts.push(uFragment.part);
            // In-reference-to goes after the authored text; without any, after the leading stamped text (e.g. persona prefix) - inside the outer prefix/suffix either way.
            if (uFragment.fId === lastPromptFragmentId || (!lastPromptFragmentId && !isUnstampedFragment(uFragment) && inReferenceToInsertIndex === uMsg.parts.length - 1))
              inReferenceToInsertIndex = uMsg.parts.length;
            break;

          case 'reference':
            const refPart = uFragment.part;
            const refPartRt = refPart.rt;
            switch (refPartRt) {

              case 'zync':
                const zt = refPart.zType;
                switch (zt) {

                  case 'asset':
                    const at = refPart.assetType;
                    switch (at) {

                      case 'image':
                        // dereference the Zync Image Asset, converting it to an inline image
                        try {
                          uMsg.parts.push(await aixConvertZyncImageAssetRefToInlineImageOrThrow(refPart, false));
                        } catch (error: any) {
                          if (IGNORE_CGR_NO_IMAGE_DEREFERENCE) console.warn(`Zync asset reference from the user missing in the chat generation request because: ${error?.message || error?.toString() || 'Unknown error'} - continuing without`);
                          else throw error;
                        }
                        break;

                      case 'audio':
                        // dereference the Zync Audio Asset, converting it to an inline buffer
                        throw new Error('[DEV] audio assets from the user are not supported yet');

                      default:
                        const _exhaustiveCheck: never = at;
                        console.warn('aixCGR_FromDMessages: unexpected Zync asset type from the user', at);
                        break;
                    }
                    break;

                  default:
                    const _exhaustiveCheck: never = zt;
                    break;
                }
                break;

              case '_sentinel':
                break; // not a real case

              default:
                const _exhaustiveCheck: never = refPartRt;
                console.warn('aixCGR_FromDMessages: unexpected User fragment part type', refPartRt);
            }
            break;

          case 'image_ref':
            // note, we don't resize, as the user image is resized following the user's preferences
            try {
              uMsg.parts.push(await aixConvertImageRefToInlineImageOrThrow(uFragment.part, false));
            } catch (error: any) {
              if (IGNORE_CGR_NO_IMAGE_DEREFERENCE) console.warn(`Image from the user missing in the chat generation request because: ${error?.message || error?.toString() || 'Unknown error'} - continuing without`);
              else throw error;
            }
            break;

          case 'doc':
            uMsg.parts.push(uFragment.part);
            break;

          case 'hosted_resource':
            // URL-referenced media (user-added video): lower to a media_url wire part - pure JSON, no dereference
            // NOTE: 'url' comes from the user, is the first one we make come from them - however the others are usually only in assistant messages, we haven't tried roundtripping them
            if (uFragment.part.resource.via === 'url') {
              if (uFragment.part.muted)
                uMsg.parts.push({ pt: 'text', text: hostedResourceMutedText(uFragment.part.resource) }); // muted: the referent stays, the media tokens don't
              else {
                const { url, mediaKind, mimeType } = uFragment.part.resource;
                uMsg.parts.push({ pt: 'media_url', mediaKind, url, ...(mimeType ? { mimeType } : {}) });
              }
            } else
              console.warn('aixCGR_FromDMessages: unexpected Non-User hosted resource via', uFragment.part.resource.via);
            break;

          // skipped (non-user)
          case 'error':
          case 'aix.issue':
          case 'tool_invocation':
          case 'tool_response':
            console.warn('aixCGR_FromDMessages: unexpected Non-User fragment part type', (uFragment.part as any).pt);
            break;

          default:
            const _exhaustiveCheck: never = uFragment.part;
            console.warn('aixCGR_FromDMessages: unexpected User fragment part type', (uFragment.part as any).pt);
        }
        return uMsg;
      }, Promise.resolve({ role: 'user', parts: [] } as AixMessages_UserMessage));

      // handle in-reference-to metadata (the quoted text the user replies to): after the authored prompt, independent of attachment order and muted media
      if (m.metadata?.inReferenceTo?.length) {
        aixChatMessageUser.parts.splice(inReferenceToInsertIndex, 0, _clientCreateAixMetaInReferenceToPart(m.metadata.inReferenceTo));
      }

      // (on User messages) handle the ant-cache-prompt user/auto flags
      if (mHasAntCacheFlag)
        aixChatMessageUser.parts.push(_clientCreateAixMetaCacheControlPart('anthropic-ephemeral'));

      acc.chatSequence.push(aixChatMessageUser);

    } else if (dMessageRole === 'assistant') {

      // (Gemini image models) only the latest image answer is sent: the user turns around an older one become adjacent
      const isSignedImageAnswer = _index === signedImageAnswerIndex;
      if (assistantImages === 'gemini-latest-signed' && !isSignedImageAnswer && _isAssistantImageAnswer(m))
        return acc;

      const modelMessage: AixMessages_ModelMessage = { role: 'model', parts: [] };
      let modelErrorParts = 0;

      for (const aFragment of m.fragments) {

        if ((!isContentOrAttachmentFragment(aFragment) && !isVoidThinkingFragment(aFragment)) || aFragment.part.pt === '_pt_sentinel')
          continue;

        // aPart is a DMessageFragment['part'], and we use TS for type narrowing
        const aPart = aFragment.part;
        // a picture's Gemini thought signature goes back with the signed image answer only
        const _vnd = isSignedImageAnswer ? aFragment.vendorState : _withoutGeminiPictureSignature(aFragment.vendorState, _isImageFragment(aFragment));
        switch (aPart.pt) {

          case 'text':
          case 'tool_invocation':
            // Key place where the Aix Zod inferred types are compared to the Typescript defined DMessagePart* types
            // - in case of error, check that the types in `chat.fragments.ts` and `aix.wiretypes.ts` are in sync
            modelMessage.parts.push(_vnd ? { ...aPart, _vnd } : aPart);
            break;

          case 'ma':
            // Preserve reasoning continuity across turns. Three channels, any one is sufficient:
            // - Anthropic: part.textSignature / part.redactedData (bespoke fields, see Anthropic extended thinking docs)
            // - Responses vendors (AixWire_Vendors.RSP_VENDORS) / Gemini: _vnd sidecar (reasoningItem.* / thoughtSignature, opaque continuity handle)
            // - DeepSeek V4 (OpenAI chat-completions): plain reasoning text in aText is the payload itself
            const rspReasoning = _vnd && AixWire_Vendors.RSP_VENDORS.map(d => _vnd[d]?.reasoningItem).find(r => !!r); // any namespace: the adapter replays only its own; Muse Spark often returns an empty summary, so the handle is the only signal
            const hasReasoningHandle =
              (aPart.textSignature || aPart.redactedData?.length)
              || (rspReasoning?.encryptedContent || rspReasoning?.id)
              || (aPart.aText && aPart.aType === 'reasoning'); // DeepSeek V4 reasoning in plain text - NOTE: will send LOTS of 'ma' parts (e.g. to Gemini, which doesn't even need them)
            if (hasReasoningHandle) {
              const aModelAuxPart = aPart as AixParts_ModelAuxPart; // NOTE: this is a forced cast from readonly string[] to string[], but not a big deal here
              modelMessage.parts.push(_vnd ? { ...aModelAuxPart, _vnd } : aModelAuxPart);
            } else {
              // If none are present (e.g. summary-only reasoning from a vendor with no signed handle), drop the ma part silently;
              // - passing a bare reasoning reference errors out on some providers (e.g. OpenAI stateless returns "Item with id rs_... not found. ... remove this item from your input.")
              // console.log('[DEV] aixCGR_FromDMessages: dropping ma part from Assistant message as it has no reasoning handle', { aPart });
            }
            break;

          case 'doc':
            // TODO
            console.warn('aixCGR_FromDMessages: doc part from Assistant not implemented yet');
            // mMsg.parts.push(aPart);
            break;

          case 'error':
            // after content, the error tells the model what went wrong (a cut reply, a failed image); a turn of errors alone is not sent (below)
            modelMessage.parts.push({ pt: 'text', text: `[ERROR] ${aPart.error}` });
            modelErrorParts++;
            break;

          case 'aix.issue': {
            // the record's policy decides what the model sees (aix.issues.policy.ts); a replayed issue counts as an error part for the errors-alone rule
            const replayText = aixIssueReplayText(aPart.issue);
            if (replayText) {
              modelMessage.parts.push({ pt: 'text', text: replayText });
              modelErrorParts++;
            }
            break;
          }

          case 'reference':
            const refPart = aPart;
            const refPartRt = refPart.rt;
            switch (refPartRt) {

              case 'zync':
                const zt = refPart.zType;
                switch (zt) {

                  case 'asset':
                    const at = refPart.assetType;
                    switch (at) {

                      case 'image':
                        // dereference the Zync Image Asset, converting it to an inline image
                        const legacyImageRefPart = refPart._legacyImageRefPart;
                        const imageSize = legacyImageRefPart && legacyImageRefPart.dataRef.reftype === 'dblob' ? legacyImageRefPart?.dataRef?.bytesSize ?? 0 : 0;
                        const resizeMode = assistantImageResizeMode(_index, imageSize, !!_vnd?.gemini?.thoughtSignature);
                        try {
                          const aixPart = await aixConvertZyncImageAssetRefToInlineImageOrThrow(refPart, resizeMode);
                          modelMessage.parts.push(_vnd ? { ...aixPart, _vnd } : aixPart);
                        } catch (error: any) {
                          if (IGNORE_CGR_NO_IMAGE_DEREFERENCE) console.warn(`Zync asset reference from the assistant missing in the chat generation request because: ${error?.message || error?.toString() || 'Unknown error'} - continuing without`);
                          else throw error;
                        }
                        break;

                      case 'audio':
                        // dereference the Zync Audio Asset, converting it to an inline buffer
                        throw new Error('[DEV] audio assets from the assistant are not supported yet');

                      default:
                        const _exhaustiveCheck: never = at;
                        console.warn('aixCGR_FromDMessages: unexpected Zync asset type from the assistant', at);
                        break;
                    }
                    break;

                  default:
                    const _exhaustiveCheck: never = zt;
                    break;
                }
                break;

              case '_sentinel':
                break; // not a real case

              default:
                const _exhaustiveCheck: never = refPartRt;
                console.warn('aixCGR_FromDMessages: unexpected Assistant fragment part type', refPartRt);
            }
            break;

          case 'image_ref':
            // the size it goes back at depends on the model asked - see AixCGR_AssistantImages
            const imageSize = aPart.dataRef.reftype === 'dblob' ? aPart.dataRef?.bytesSize ?? 0 : 0;
            const resizeMode = assistantImageResizeMode(_index, imageSize, !!_vnd?.gemini?.thoughtSignature);
            try {
              const aixPart = await aixConvertImageRefToInlineImageOrThrow(aPart, resizeMode);
              modelMessage.parts.push(_vnd ? { ...aixPart, _vnd } : aixPart);
            } catch (error: any) {
              if (IGNORE_CGR_NO_IMAGE_DEREFERENCE) console.warn(`Image from the assistant missing in the chat generation request because: ${error?.message || error?.toString() || 'Unknown error'} - continuing without`);
              else throw error;
            }
            break;

          case 'tool_response':
            // Validation of DMessageToolResponsePart of response.type: 'function_call'
            // - NOTE: for now we make the large assumption that responses are JSON objects, not arrays, not strings
            // - This was done for Gemini as the response needs to be an object; however we will need to decide:
            // TODO: decide the responses policy: do we allow only objects? if not, then what's the rule to convert objects to Gemini's inputs?
            if (isToolResponseFunctionCallPart(aPart)) {
              let resultObject: any;
              try {
                resultObject = JSON.parse(aPart.response.result);
              } catch (error: any) {
                throw new Error('[AIX validation] expecting `tool_response` to be parseable');
              }
              if (!resultObject || typeof resultObject !== 'object')
                throw new Error('[AIX validation] expecting `tool_response` to be a JSON object');
              if (Array.isArray(resultObject))
                throw new Error('[AIX validation for Gemini] expecting `tool_response` to not be an array');
            }
            modelMessage.parts.push(_vnd ? { ...aPart, _vnd } : aPart);
            break;

          case 'hosted_resource':
            // Hosted resources are download-only artifacts - emit a text placeholder for model context
            // NOTE: disabled for now - we don't know how usefult this hinting it, and we're clashing with proprietary Anthropic prompts
            // modelMessage.parts.push({
            //   pt: 'text',
            //   text: `[Output file: ${aPart.resource.via === 'anthropic' ? aPart.resource.fileId : 'unknown'}]`,
            //   // ...(aPart.resource.via === 'anthropic' && {
            //   //   _vnd: { anthropic: { containerUpload: { fileId: aPart.resource.fileId, ...(aPart.resource.containerId && { containerId: aPart.resource.containerId }) } } },
            //   // }),
            // });
            break;

          default:
            const _exhaustiveCheck: never = aPart;
            console.warn('aixCGR_FromDMessages: unexpected Assistant fragment part', aPart);
            break;
        }
      }

      // a turn of errors alone (e.g. a rejected request) is not sent: the model never answered, and with the error in its place it treats the user's prompt as handled;
      // the user turns around it become adjacent, as with a skipped or an empty assistant message
      if (modelMessage.parts.length > modelErrorParts) {

        // (on Assistant messages) handle the ant-cache-prompt user/auto flags, on the very last message
        if (mHasAntCacheFlag)
          modelMessage.parts.push(_clientCreateAixMetaCacheControlPart('anthropic-ephemeral'));

        acc.chatSequence.push(modelMessage);
      }

    } else {

      // DEV MODE: THROW ERROR, to aid the porting efforts
      if (process.env.NODE_ENV === 'development')
        throw new Error(`[DEV] aixCGR_FromDMessages: unexpected message role ${m.role}. Please PORT the caller to the systemIntruction API change.`);

      // TODO: implement mid-chat system messages if needed
      // NOTE: the API should just disallow 'system' messages in the middle of the chat
      console.warn('[DEV] aixCGR_FromDMessages: unexpected message role', m.role);

    }

    return acc;
  }, Promise.resolve({
    systemMessage: null,
    chatSequence: [],
  } as Pick<AixAPIChatGenerate_Request, 'systemMessage' | 'chatSequence'>) /* this is the key to the new version of this function which doesn't extract system messages anymore */);

  // as promised we only return this as we only built this, and not the full CGR.
  return cgr.chatSequence;
}


/// Parts that differ from DMessage*Part to AIX

export async function aixConvertZyncImageAssetRefToInlineImageOrThrow(assetRefPart: Immutable<DMessageZyncAssetReferencePart>, resizeMode: LLMImageResizeMode | false): Promise<AixParts_InlineImagePart> {

  // during transition period, use legacy fallback if available
  if (assetRefPart._legacyImageRefPart)
    return aixConvertImageRefToInlineImageOrThrow(assetRefPart._legacyImageRefPart, resizeMode);

  // Future: Full Asset system implementation
  // FIXME: [ASSET] get the Blob (local > download if missing) associated to the DAsset, pointed to by the reference, and convert it to base64 when used inline
  // const asset = await zyncAssetActions().getAssetData(assetRefPart.zUuid);
  // if (asset && asset.binaryData)
  //   return _clientCreateAixInlineImagePart(asset.binaryData.base64, asset.mimeType);

  throw new Error(`Asset reference ${assetRefPart.zUuid} - Asset system not yet implemented or legacy fallback missing`);
}

export async function aixConvertImageRefToInlineImageOrThrow(imageRefPart: Immutable<DMessageImageRefPart>, resizeMode: LLMImageResizeMode | false): Promise<AixParts_InlineImagePart> {

  // validate
  const { dataRef } = imageRefPart;
  if (dataRef.reftype !== 'dblob' || !('dblobAssetId' in dataRef)) {
    console.warn('Image reference is not supported', imageRefPart);
    throw new Error('Image reference is not supported');
  }

  // get image asset
  const imageAsset = await getImageAsset(dataRef.dblobAssetId);
  if (!imageAsset) {
    console.warn('Image asset not found', imageRefPart);
    throw new Error('Image asset not found');
  }

  // base64 -> blob conversion
  let { mimeType, base64: base64Data } = imageAsset.data;

  // convert if requested (with intermediate Blob transformation)
  if (resizeMode) {
    try {
      // convert base64 -> Blob
      const imageBlob = await convert_Base64WithMimeType_To_Blob(base64Data, mimeType, 'aixConvertImageRefToInlineImage');
      // resize Blob
      const resizedOp = await imageBlobResizeIfNeeded(imageBlob, resizeMode, MODEL_IMAGE_RESCALE_MIMETYPE, MODEL_IMAGE_RESCALE_QUALITY);
      if (resizedOp) {
        // if resized, convert resized Blob back to base64
        base64Data = await convert_Blob_To_Base64(resizedOp.blob, 'aixConvertImageRefToInlineImage');
        mimeType = resizedOp.blob.type as any;
      }
    } catch (resizeError) {
      console.warn('[DEV] aixConvertImageRefToInlineImageOrThrow: Error resizing image:', resizeError);
      // continue without resizing, as this is not critical
    }
  }

  // resolve the effective mime type (stored value, falling back to the data reference's)
  mimeType = mimeType || dataRef.mimeType as any;

  // wire-compat gate: the AIX schema only accepts jpeg/png/webp, but stored assets can carry
  // other types (e.g. a small gif that never needed resizing) - transcode those here, which
  // also heals legacy blobs; on undecodable images this throws, and callers drop just this
  // image instead of the whole request failing server-side validation
  if (!AIX_WIRE_IMAGE_MIMETYPES.includes(mimeType)) {
    const imageBlob = await convert_Base64WithMimeType_To_Blob(base64Data, mimeType, 'aixConvertImageRefToInlineImage.wireGate');
    const convertedOp = await imageBlobConvertType(imageBlob, MODEL_IMAGE_RESCALE_MIMETYPE, MODEL_IMAGE_RESCALE_QUALITY);
    base64Data = await convert_Blob_To_Base64(convertedOp.blob, 'aixConvertImageRefToInlineImage.wireGate');
    mimeType = convertedOp.blob.type as any;
  }

  return _clientCreateAixInlineImagePart(base64Data, mimeType);
}

function _isImageFragment(fragment: Immutable<DMessageFragment>): boolean {
  return isContentOrAttachmentFragment(fragment) && isImagePart(fragment.part);
}

/** An assistant message that has an image in it. */
function _isAssistantImageAnswer(message: Pick<Immutable<DMessage>, 'role' | 'fragments'>): boolean {
  return message.role === 'assistant' && message.fragments.some(_isImageFragment);
}

/**
 * The vendor state of a fragment, without a Gemini thought signature that carries a picture: any signature of an image, and
 * elsewhere one of a picture's size (GEMINI_PICTURE_SIGNATURE_MIN_LENGTH).
 */
function _withoutGeminiPictureSignature(vnd: Immutable<DMessageFragmentVendorState> | undefined, isImage: boolean): Immutable<DMessageFragmentVendorState> | undefined {
  const signature = vnd?.gemini?.thoughtSignature;
  if (!vnd || !signature || (!isImage && signature.length < GEMINI_PICTURE_SIGNATURE_MIN_LENGTH)) return vnd;
  const { gemini: _dropped, ...others } = vnd;
  return Object.keys(others).length ? others : undefined;
}

function _clientCreateAixInlineImagePart(base64: string, mimeType: string): AixParts_InlineImagePart {
  return { pt: 'inline_image', mimeType: (mimeType || 'image/png') as AixParts_InlineImagePart['mimeType'], base64 };
}

function _clientCreateAixMetaCacheControlPart(control: AixParts_MetaCacheControl['control']): AixParts_MetaCacheControl {
  return { pt: 'meta_cache_control', control: control };
}

function _clientCreateAixMetaInReferenceToPart(items: Immutable<DMetaReferenceItem[]>): AixParts_MetaInReferenceToPart {
  return { pt: 'meta_in_reference_to', referTo: items.map(refItem => ({ ...refItem })) };
}


/// Client-side hotfixes


export async function clientHotFixGenerateRequest_ApplyAll(llmInterfaces: DLLM['interfaces'], aixChatGenerate: AixAPIChatGenerate_Request, modelName: string): Promise<{
  hotfixNoStream: boolean;
  workaroundsCount: number;
}> {

  let workaroundsCount = 0;

  // Strip cache-breakpoint hints for models without explicit prompt-caching support. The auto-breakpoint
  // policy flags messages regardless of the active model (and flags persist when switching models), so
  // acting adapters (Anthropic, OpenRouter) must only see hints when the model advertises the capability.
  // Silent: this is the normal path for most models, not a workaround.
  if (!llmInterfaces.includes(LLM_IF_ANT_PromptCaching))
    clientHotFixGenerateRequest_StripCacheHints(aixChatGenerate);

  // Apply the remove-sys0 hot fix - at the time of doing it, Gemini Image Generation does not use the system instructions
  if (llmInterfaces.includes(LLM_IF_HOTFIX_StripSys0))
    workaroundsCount += clientHotFixGenerateRequest_StripSys0(aixChatGenerate);

  // Apply the cast-sys0-to-usr0 hot fix (e.g. o1-preview); however this is a late-stage emergency hotfix as we expect the caller to be aware of this logic
  if (llmInterfaces.includes(LLM_IF_HOTFIX_Sys0ToUsr0))
    workaroundsCount += clientHotFixGenerateRequest_Sys0ToUsr0(aixChatGenerate);

  // Apply the strip-images hot fix (e.g. o1-preview); however this is a late-stage emergency hotfix as we expect the caller to be aware of this logic
  if (llmInterfaces.includes(LLM_IF_HOTFIX_StripImages))
    workaroundsCount += clientHotFixGenerateRequest_StripImages(aixChatGenerate);

  // Apply the no-webp hot fix - convert WebP images to JPEG (smaller) or PNG (lossless)
  if (llmInterfaces.includes(LLM_IF_HOTFIX_NoWebP))
    workaroundsCount += await clientHotFixGenerateRequest_ConvertWebP(aixChatGenerate, 'image/jpeg');

  // Disable streaming for select chat models that don't support it (e.g. o1-preview (old) and o1-2024-12-17)
  const hotfixNoStream = llmInterfaces.includes(LLM_IF_HOTFIX_NoStream);

  if (workaroundsCount > 0)
    console.warn(`[DEV] Working around '${modelName}' model limitations: client-side applied ${workaroundsCount} workarounds`);

  return { hotfixNoStream, workaroundsCount };

}


/** Remove meta_cache_control parts in-place - for models without explicit prompt-caching support. */
function clientHotFixGenerateRequest_StripCacheHints(aixChatGenerate: AixAPIChatGenerate_Request): void {
  const stripParts = (parts: { pt: string }[]) => {
    for (let i = parts.length - 1; i >= 0; i--)
      if (parts[i].pt === 'meta_cache_control')
        parts.splice(i, 1);
  };
  if (aixChatGenerate.systemMessage)
    stripParts(aixChatGenerate.systemMessage.parts);
  aixChatGenerate.chatSequence.forEach(message => stripParts(message.parts));
}

/**
 * Hot fix for models that don't support vision input and we need to perform the fix ahead of AIX send.
 *
 * Notes for the o1-2024-12-17 model:
 * - we don't strip inline images, as o1 supports them
 */
function clientHotFixGenerateRequest_StripImages(aixChatGenerate: AixAPIChatGenerate_Request): number {

  let workaroundsCount = 0;

  // Note: other conversions that would translate to system inside the AIX Dispatch will be handled there, as we have a
  // higher level representation here, where the roles are 'user', 'model', and 'tool'.

  // Remove any inline images from the system message (persona images) and the entire chat sequence
  const { systemMessage, chatSequence } = aixChatGenerate;
  for (const message of systemMessage ? [systemMessage, ...chatSequence] : chatSequence) {

    // Iterate over message parts and remove inline images
    for (let j = message.parts.length - 1; j >= 0; j--) {
      if (message.parts[j].pt === 'inline_image') {
        workaroundsCount++;
        message.parts.splice(j, 1);
      }
    }
  }

  // Log the number of workarounds applied
  return workaroundsCount;

}

/**
 * Hot fix for models that don't support WebP images - converts to JPEG or PNG
 */
async function clientHotFixGenerateRequest_ConvertWebP(aixChatGenerate: AixAPIChatGenerate_Request, toFormat: 'image/jpeg' | 'image/png'): Promise<number> {

  let workaroundsCount = 0;
  const quality = toFormat === 'image/jpeg' ? 0.92 : 1.0;

  // the system message carries inline images too (persona images)
  const { systemMessage, chatSequence } = aixChatGenerate;
  for (const message of systemMessage ? [systemMessage, ...chatSequence] : chatSequence) {
    for (let j = 0; j < message.parts.length; j++) {
      const part = message.parts[j];
      if (part.pt === 'inline_image' && part.mimeType === 'image/webp') {
        try {
          const webpBlob = await convert_Base64WithMimeType_To_Blob(part.base64, 'image/webp', 'hotfix-no-webp');
          const { blob: convertedBlob } = await imageBlobConvertType(webpBlob, toFormat, quality);
          const convertedBase64 = await convert_Blob_To_Base64(convertedBlob, 'hotfix-no-webp');
          message.parts[j] = { pt: 'inline_image', mimeType: toFormat, base64: convertedBase64 };
          workaroundsCount++;
        } catch (error) {
          console.warn('[DEV] clientHotFixGenerateRequest_ConvertWebP: Error converting image:', error);
        }
      }
    }
  }

  return workaroundsCount;

}

/**
 * Hot fix for models that don't want the system message - e.g. Gemini Image Generation (although this may change)
 */
function clientHotFixGenerateRequest_StripSys0(aixChatGenerate: AixAPIChatGenerate_Request): number {

  const workaroundsCount = aixChatGenerate.systemMessage?.parts?.length ? 1 : 0;
  aixChatGenerate.systemMessage = null;
  return workaroundsCount;

}


/**
 * Hot fix for handling system messages in models that do not support them, such as `o1-preview`.
 * -> Converts System to User messages for compatibility.
 *
 * Notes for the o1-2024-12-17 model:
 * - we don't cast the system to user, as the aix dispatcher is casting the 'system' message to 'developer'
 */
function clientHotFixGenerateRequest_Sys0ToUsr0(aixChatGenerate: AixAPIChatGenerate_Request): number {

  // Convert the main system message if it exists
  if (!aixChatGenerate.systemMessage)
    return 0;

  // Convert system message to user message
  const systemAsUser: AixMessages_UserMessage = {
    role: 'user',
    parts: aixChatGenerate.systemMessage.parts,
  };

  // Insert the converted system message at the beginning of the chat sequence (recreating the array to not alter the original)
  aixChatGenerate.chatSequence = [...aixChatGenerate.chatSequence];
  aixChatGenerate.chatSequence.unshift(systemAsUser);

  // Remove the original system message
  aixChatGenerate.systemMessage = null;

  // Log the workaround applied
  return 1;

}
