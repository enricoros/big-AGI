import * as React from 'react';
import type { FileWithHandle } from 'browser-fs-access';
import { useShallow } from 'zustand/react/shallow';

import type { SxProps } from '@mui/joy/styles/types';
import { Box, List } from '@mui/joy';

import type { SystemPurposeExample } from '../../../data';

import type { AixReattachMode } from '~/modules/aix/client/aix.client';
import { aixThrottleUnits } from '~/modules/aix/client/aix.client.throttle';
import type { DiagramConfig } from '~/modules/aifn/digrams/DiagramsModal';
import { ERCDiffContextProvider } from '~/modules/blocks/enhanced-code/ERCDiffContext';
import { speakText, speakTextSurfaceFailure } from '~/modules/speex/speex.client';
import { WhatsNewEmptyChatLine } from '~/modules/news/components/WhatsNewIndicators';

import type { ConversationHandler } from '~/common/chat-overlay/ConversationHandler';
import { getLLMContextTokens, LLM_IF_ANT_PromptCaching, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { ShortcutKey, useGlobalShortcuts } from '~/common/components/shortcuts/useGlobalShortcuts';
import { clipboardInterceptCtrlCForCleanup } from '~/common/util/clipboardUtils';
import { convertFilesToDAttachmentFragments } from '~/common/attachment-drafts/attachment.pipeline';
import { getRenderHTMLInitial, useUIContentScaling } from '~/common/stores/store-ui';
import { openFileForAttaching } from '~/common/components/ButtonAttachFiles';
import { optimaOpenPreferences } from '~/common/layout/optima/useOptima';
import { themeMinWidthChatPane } from '~/common/app.theme';
import { useChatOverlayStore } from '~/common/chat-overlay/store-perchat_vanilla';
import { useScrollToBottom } from '~/common/scroll-to-bottom/useScrollToBottom';

import { DConversationId, excludeSystemMessages } from '~/common/stores/chat/chat.conversation';
import { createDMessageFromFragments, createDMessageTextContent, DMessage, DMessageGenerator, DMessageId, DMessagePresentation, DMessageRole, DMessageUserFlag, DMetaReferenceItem } from '~/common/stores/chat/chat.message';
import { createTextContentFragment, DMessageFragment, DMessageFragmentId } from '~/common/stores/chat/chat.fragments';
import { messagePatchPresentation } from '~/common/stores/chat/chat.message.presentation';
import { orderedUserFragments } from '~/common/stores/chat/chat.fragment-order';
import { useChatStore } from '~/common/stores/chat/store-chats';
import { useLLM } from '~/common/stores/llms/llms.hooks';
import { useModelDomain } from '~/common/stores/llms/hooks/useModelDomain';

import { CMLZeroConversation } from './messages-list/CMLZeroConversation';
import { ChatCleanupControls } from './ChatCleanupList';
import { ChatMessageStreamingMemo } from './message/ChatMessage';
import { Ephemerals } from './Ephemerals';
import { PersonaSelector } from './persona-selector/PersonaSelector';
import { getUserMessageFragmentPlacement, useChatShowSystemMessages, useChatMessageTimestampMode } from '../store-app-chat';


const stableNoMessages: DMessage[] = [];

/**
 * A list of ChatMessages
 */
export function ChatMessageList(props: {
  conversationId: DConversationId | null,
  conversationHandler: ConversationHandler | null,
  capabilityHasT2I: boolean,
  fitScreen: boolean,
  isFocused: boolean,
  isMobile: boolean,
  isMessageSelectionMode: boolean,
  onConversationBranch: (conversationId: DConversationId, messageId: string, addSplitPane: boolean) => void,
  onConversationExecuteHistory: (conversationId: DConversationId) => Promise<void>,
  onConversationNew: (forceNoRecycle: boolean, isIncognito: boolean) => void,
  onTextDiagram: (diagramConfig: DiagramConfig | null) => void,
  onTextImagine: (conversationId: DConversationId, selectedText: string) => Promise<void>,
  setIsMessageSelectionMode: (isMessageSelectionMode: boolean) => void,
  sx?: SxProps,
}) {

  // state
  const [isImagining, setIsImagining] = React.useState(false);
  const [isSpeaking, setIsSpeaking] = React.useState(false);
  const [selectedMessages, setSelectedMessages] = React.useState<Set<string>>(new Set());

  // external state
  const contentScaling = useUIContentScaling();
  const { notifyBooting } = useScrollToBottom();
  const [showSystemMessages] = useChatShowSystemMessages();
  const [messageTimestampMode] = useChatMessageTimestampMode();
  const { conversationMessages, historyTokenCount } = useChatStore(useShallow(({ conversations }) => {
    const conversation = conversations.find(conversation => conversation.id === props.conversationId);
    return {
      conversationMessages: conversation ? conversation.messages : stableNoMessages,
      historyTokenCount: conversation ? conversation.tokenCount : 0,
    };
  }));
  const { domainModelId: chatLLMId } = useModelDomain('primaryChat');
  const chatLLM = useLLM(chatLLMId) ?? null;
  const { _composerInReferenceToCount, ephemerals } = useChatOverlayStore(props.conversationHandler?.conversationOverlayStore ?? null, useShallow(state => ({
    _composerInReferenceToCount: state.inReferenceTo?.length ?? 0,
    ephemerals: state.ephemerals?.length ? state.ephemerals : null,
  })));

  // derived state
  const { conversationHandler, conversationId, capabilityHasT2I, onConversationBranch, onConversationExecuteHistory, onTextDiagram, onTextImagine } = props;
  const chatLLMAntPromptCaching = chatLLM?.interfaces?.includes(LLM_IF_ANT_PromptCaching) ?? false;
  const chatLLMContextTokens = getLLMContextTokens(chatLLM) ?? null;
  const chatLLMSupportsImages = chatLLM?.interfaces?.includes(LLM_IF_OAI_Vision) ?? false;
  const composerCanAddInReferenceTo = _composerInReferenceToCount < 5;
  const composerHasInReferenceTo = _composerInReferenceToCount > 0;

  const firstUserMessageId = messageTimestampMode === 'auto' ? conversationMessages.find(message => message.role === 'user')?.id : undefined;
  const lastMessageId = conversationMessages.at(-1)?.id;

  // text actions

  const handleRunExample = React.useCallback(async (example: SystemPurposeExample) => {
    if (!conversationId || !conversationHandler) return;

    // Simple Example Prompt (User text message)
    if (typeof example === 'string') {
      conversationHandler.messageAppend(createDMessageTextContent('user', example)); // [chat] append user:persona question
      await onConversationExecuteHistory(conversationId);
      return;
    }

    // User-Action Example Prompts (User text message + File attachments)
    switch (example.action) {
      case 'require-data-attachment':
        await openFileForAttaching(true, async (filesWithHandle) => {

          // Retrieve fully-fledged Attachment Fragments (converted/extracted, with sources, mimes, etc.) from the selected files
          const attachmentFragments = await convertFilesToDAttachmentFragments('file-open', filesWithHandle, {
            hintAddImages: chatLLMSupportsImages,
          });

          // Create a User message with the prompt and the attachment fragments
          if (attachmentFragments.length) {
            const sortedUserFragments = orderedUserFragments([createTextContentFragment(example.prompt), ...attachmentFragments], getUserMessageFragmentPlacement());
            conversationHandler.messageAppend(createDMessageFromFragments('user', sortedUserFragments)); // [chat] append user:persona question + attachment(s)
            await onConversationExecuteHistory(conversationId);
          }
        });
        break;
      case undefined:
        // an example object without an action: nothing to run (string examples are handled above)
        break;
    }
  }, [conversationHandler, conversationId, onConversationExecuteHistory, chatLLMSupportsImages]);

  const handleMessageContinue = React.useCallback(async (_messageId: DMessageId /* Ignored for now */, continueText: null | string) => {
    if (conversationId && conversationHandler) {
      conversationHandler.messageAppend(createDMessageTextContent('user', continueText || 'Continue')); // [chat] append user:Continue (or custom text, likely from an 'option')
      await onConversationExecuteHistory(conversationId);
    }
  }, [conversationHandler, conversationId, onConversationExecuteHistory]);


  // Resume in-flight tracking - lives at this level (NOT inside BlockOpUpstreamResume) so it
  // survives an unmount of the message bubble during a long-running stream (e.g. Deep Research):
  // pane switch, cleanup mode, ancestry collapse. Completion itself no longer remounts the message.
  // - `resumeInFlight` (state) drives the loading/Detach UI on BlockOpUpstreamResume via props.
  // - `resumeAbortersRef` (ref) holds the AbortController so Detach can abort even after an unmount.
  // Map keyed by messageId so multiple messages could in principle resume concurrently.
  const [resumeInFlight, setResumeInFlight] = React.useState<Record<DMessageId, AixReattachMode>>({});
  const resumeAbortersRef = React.useRef<Map<DMessageId, AbortController>>(new Map());

  const handleMessageUpstreamResume = React.useCallback(async (generator: DMessageGenerator, messageId: DMessageId, mode: AixReattachMode) => {
    if (!conversationId || !conversationHandler) return;
    if (!generator.upstreamHandle) throw new Error('No upstream handle on generator');

    // For AIX generators the DLLMId is at .aix.mId
    const llmId = generator.mgt === 'aix' ? generator.aix.mId : undefined;
    if (!llmId) throw new Error('No model id on generator');

    const controller = new AbortController();
    resumeAbortersRef.current.set(messageId, controller);
    setResumeInFlight(prev => ({ ...prev, [messageId]: mode }));

    const { aixCreateChatGenerateContext, aixReattachContent_DMessage_orThrow } = await import('~/modules/aix/client/aix.client');
    try {
      await aixReattachContent_DMessage_orThrow(
        llmId,
        generator,
        aixCreateChatGenerateContext('conversation', conversationId),
        mode,
        { abortSignal: controller.signal, throttleParallelThreads: aixThrottleUnits(1) }, // Detach: aborting kills the local fetch; upstream run keeps going.
        (update, isDone) => {
          // the first update comes before the replay's content, with no fragments: the message keeps what it shows until then
          const includeFragments = update.fragments.length > 0 || isDone;
          conversationHandler.messageEdit(messageId, {
            ...(includeFragments && { fragments: update.fragments }),
            generator: update.generator,
            pendingIncomplete: update.pendingIncomplete,
          }, isDone, isDone); // remove the pending state and update only when done
        },
      );
    } finally {
      // Clear local tracking only if this attempt is still the current one (avoid races on rapid retry)
      if (resumeAbortersRef.current.get(messageId) === controller)
        resumeAbortersRef.current.delete(messageId);
      setResumeInFlight(prev => {
        if (prev[messageId] !== mode) return prev;
        const { [messageId]: _, ...rest } = prev;
        return rest;
      });
    }

    // Manual reattach is one-shot: on failure (e.g. upstream 404 from expired or already-consumed handle),
    // drop the upstreamHandle so the Resume button doesn't keep luring the user into the same error.
    // On 'aborted' we keep it so the user can try again later; on 'completed' the reassembler already cleared it.
    // 2026-04-22: disabled; it was removing the connect button on a connection error (e.g. wifi drop)
    // if (result.outcome === 'failed' && result.generator?.upstreamHandle)
    //   conversationHandler.messageEdit(messageId, {
    //     generator: { ...result.generator, upstreamHandle: undefined },
    //   }, false /* messageComplete */, true /* touch */);
  }, [conversationHandler, conversationId]);

  const handleMessageUpstreamDetach = React.useCallback((messageId: DMessageId) => {
    resumeAbortersRef.current.get(messageId)?.abort();
  }, []);


  const handleMessageUpstreamDelete = React.useCallback(async (generator: DMessageGenerator, messageId: DMessageId) => {
    if (!conversationId || !conversationHandler) return;
    if (!generator.upstreamHandle) throw new Error('No upstream handle on generator');

    // For AIX generators the DLLMId is at .aix.mId
    const llmId = generator.mgt === 'aix' ? generator.aix.mId : undefined;
    if (!llmId) throw new Error('No model id on generator');

    const { aixDeleteUpstreamContent_orThrow } = await import('~/modules/aix/client/aix.client');
    const result = await aixDeleteUpstreamContent_orThrow(llmId, generator.upstreamHandle);

    // On success (or 404 already-gone), clear the handle locally so the buttons disappear
    if (result.ok) {
      conversationHandler.messageEdit(messageId, {
        generator: { ...generator, upstreamHandle: undefined },
      }, false /* messageComplete */, true /* touch */);
      return;
    }
    // On failure: surface to the button's error UI
    throw new Error(result.message || `Delete failed${result.httpStatus ? ` (HTTP ${result.httpStatus})` : ''}`);
  }, [conversationHandler, conversationId]);


  // message menu methods proxy

  const handleMessageAssistantFrom = React.useCallback(async (messageId: DMessageId, offset: number) => {
    if (conversationId && conversationHandler) {
      conversationHandler.historyTruncateTo(messageId, offset);
      await onConversationExecuteHistory(conversationId);
    }
  }, [conversationHandler, conversationId, onConversationExecuteHistory]);

  const handleMessageBeam = React.useCallback(async (messageId: DMessageId) => {
    // Message option menu Beam
    if (!conversationId || !conversationHandler || !conversationHandler.isValid()) return;
    const inputHistory = conversationHandler.historyViewHeadOrThrow('chat-beam-message');
    if (!inputHistory.length) return;

    // TODO: replace the Auto-Cache-hint in the history?

    // truncate the history to the given message (may or may not have more after)
    const truncatedHistory = inputHistory.slice(0, inputHistory.findIndex(m => m.id === messageId) + 1);
    const lastTruncatedMessage = truncatedHistory[truncatedHistory.length - 1];
    if (!lastTruncatedMessage) return;

    // assistant: do an in-place beam
    if (lastTruncatedMessage.role === 'assistant') {
      if (truncatedHistory.length >= 2)
        conversationHandler.beamInvoke(truncatedHistory.slice(0, -1), [lastTruncatedMessage], lastTruncatedMessage.id);
    } else if (lastTruncatedMessage.role === 'user') {
      // user: truncate and append (but if the next message is an assistant message, import it)
      const possibleNextMessage = inputHistory[truncatedHistory.length];
      if (possibleNextMessage?.role === 'assistant')
        conversationHandler.beamInvoke(truncatedHistory, [possibleNextMessage], null);
      else
        conversationHandler.beamInvoke(truncatedHistory, [], null);
    }
  }, [conversationHandler, conversationId]);

  const handleMessageBranch = React.useCallback((messageId: DMessageId) => {
    conversationId && onConversationBranch(conversationId, messageId, true);
  }, [conversationId, onConversationBranch]);

  const handleMessageTruncate = React.useCallback((messageId: DMessageId) => {
    conversationHandler?.historyTruncateTo(messageId, 0);
  }, [conversationHandler]);

  const handleMessageDelete = React.useCallback((messageId: DMessageId) => {
    conversationHandler?.messagesDelete([messageId]);
  }, [conversationHandler]);

  const handleMessageReplaceFragments = React.useCallback((messageId: DMessageId, fragments: DMessageFragment[]) => {
    conversationHandler?.messageFragmentsReplace(messageId, fragments);
  }, [conversationHandler]);

  const handleMessagePresentationChange = React.useCallback((messageId: DMessageId, update: Partial<DMessagePresentation> | null) => {
    // Without touching visible timestamps: a final write, or a non-final one while the message generates (see the helper)
    const generating = !!conversationHandler?.historyFindMessageOrThrow(messageId)?.pendingIncomplete;
    conversationHandler?.messageEdit(messageId, message => messagePatchPresentation(message, update), !generating, false);
  }, [conversationHandler]);

  const handleMessageSetRole = React.useCallback((messageId: DMessageId, role: DMessageRole) => {
    conversationHandler?.messageEdit(messageId, { role }, false, true);
  }, [conversationHandler]);

  const handleMessageToggleUserFlag = React.useCallback((messageId: DMessageId, userFlag: DMessageUserFlag, _maxPerConversation?: number) => {
    conversationHandler?.messageToggleUserFlag(messageId, userFlag, true /* touch */);
    // Note: we don't support 'maxPerConversation' yet, which is supposed to turn off the flag from the beginning if it's too numerous
    // if (_maxPerConversation) {
    //   ...
    // }
  }, [conversationHandler]);

  const handleAddInReferenceTo = React.useCallback((item: DMetaReferenceItem) => {
    conversationHandler?.overlayActions.addInReferenceTo(item);
  }, [conversationHandler]);

  const handleReattachAsFile = React.useCallback((fileWithHandle: FileWithHandle, overrideFileName?: string) => {
    conversationHandler?.overlayActions.createAttachmentDraft({
      media: 'file', origin: 'screencapture', fileWithHandle, refPath: overrideFileName || fileWithHandle.name,
    }, { hintAddImages: true });
  }, [conversationHandler]);

  const handleTextDiagram = React.useCallback(async (messageId: DMessageId, text: string) => {
    conversationId && onTextDiagram({ conversationId: conversationId, messageId, text });
  }, [conversationId, onTextDiagram]);

  const handleTextImagine = React.useCallback(async (text: string) => {
    if (!capabilityHasT2I)
      return optimaOpenPreferences('draw');
    if (conversationId) {
      setIsImagining(true);
      await onTextImagine(conversationId, text);
      setIsImagining(false);
    }
  }, [capabilityHasT2I, conversationId, onTextImagine]);

  const handleTextSpeak = React.useCallback(async (text: string) => {
    // sandwich the speaking with the indicator
    setIsSpeaking(true);
    const result = await speakText(text, undefined, { label: 'Chat speak' });
    setIsSpeaking(false);

    // open voice preferences - the actionable reaction to a missing/incomplete engine configuration
    if (!result.success && (result.errorType === 'tts-no-engine' || result.errorType === 'tts-unconfigured'))
      optimaOpenPreferences('voice');
    else
      // ...otherwise say why nothing was spoken (a 401/quota used to make this button do nothing at all)
      speakTextSurfaceFailure(result, 'speak-failed');
  }, []);


  // cleanup mode

  const { isMessageSelectionMode, setIsMessageSelectionMode } = props;

  useGlobalShortcuts('ChatMessageList_Selection', React.useMemo(() => !props.isFocused || !isMessageSelectionMode ? [] : [
    { key: ShortcutKey.Esc, action: () => setIsMessageSelectionMode(false), description: 'Close Cleanup', level: 10 - 1 },
  ], [isMessageSelectionMode, props.isFocused, setIsMessageSelectionMode]));


  // text-diff functionality: only diff the last complete message, and they're similar in size

  // const { diffTargetMessage, diffPrevText } = React.useMemo(() => {
  //   const [msgB, msgA] = conversationMessages.filter(m => m.role === 'assistant').reverse();
  //   const textB = msgB ? singleTextOrThrow(msgB) : undefined;
  //   const textA = msgA ? singleTextOrThrow(msgA) : undefined;
  //   if (textB && textA && !msgB?.pendingIncomplete) {
  //     const lenA = textA.length, lenB = textB.length;
  //     if (lenA > 80 && lenB > 80 && lenA > lenB / 3 && lenB > lenA / 3)
  //       return { diffTargetMessage: msgB, diffPrevText: textA };
  //   }
  //   return { diffTargetMessage: undefined, diffPrevText: undefined };
  // }, [conversationMessages]);


  // scroll to the very bottom of a new chat
  React.useEffect(() => {
    if (conversationId)
      notifyBooting();
  }, [conversationId, notifyBooting]);


  // style memo
  const listSx: SxProps = React.useMemo(() => ({
    p: 0,
    ...props.sx,

    // we added these after removing the minSize={20} (%) from the containing panel.
    minWidth: themeMinWidthChatPane,
    // minHeight: '180px', // not need for this, as it's already an overflow scrolling container, so one can reduce it to a pixel

    // fix for the double-border on the last message (one by the composer, one to the bottom of the message)
    // marginBottom: '-1px',

    // layout
    display: 'flex',
    flexDirection: 'column',
  }), [props.sx]);


  // no conversation: sine qua non
  if (!conversationId)
    return <CMLZeroConversation onConversationNew={props.onConversationNew} />;


  // no content: show the persona selector

  const filteredMessages = excludeSystemMessages(conversationMessages, showSystemMessages);


  if (!filteredMessages.length)
    return <>
      <Box sx={props.sx}>
        <PersonaSelector conversationId={conversationId} isMobile={props.isMobile} runExample={handleRunExample} />
      </Box>
      {/* next to the growing box, in the scroller's column: at the bottom, full width */}
      <WhatsNewEmptyChatLine />
    </>;

  return <ERCDiffContextProvider title='Compare Outputs' isMobile={props.isMobile} contentScaling={contentScaling}>

    <List role='chat-messages-list' sx={listSx} onCopy={clipboardInterceptCtrlCForCleanup}>

      {props.isMessageSelectionMode ? (
        <ChatCleanupControls
          isMobile={props.isMobile}
          conversationHandler={conversationHandler}
          conversationMessages={conversationMessages}
          filteredMessages={filteredMessages}
          historyTokenCount={historyTokenCount}
          remainingTokens={chatLLMContextTokens ? (chatLLMContextTokens - historyTokenCount) : undefined}
          selectedMessages={selectedMessages}
          setSelectedMessages={setSelectedMessages}
          onClose={() => props.setIsMessageSelectionMode(false)}
        />
      ) : filteredMessages.map((message, idx) => {

          return (

            <ChatMessageStreamingMemo
              key={'msg-' + message.id}
              message={message}
              // diffPreviousText={message === diffTargetMessage ? diffPrevText : undefined}
              fitScreen={props.fitScreen}
              hasInReferenceTo={composerHasInReferenceTo}
              showTimestamp={messageTimestampMode === 'all' || (messageTimestampMode === 'auto' && (message.id === firstUserMessageId || message.id === lastMessageId))}
              isMobile={props.isMobile}
              isBottom={idx === filteredMessages.length - 1}
              isImagining={isImagining}
              isSpeaking={isSpeaking}
              showAntPromptCaching={chatLLMAntPromptCaching}
              htmlRenderVariant={getRenderHTMLInitial() ? 'render-at-end' : 'show-code'}
              onAddInReferenceTo={!composerCanAddInReferenceTo ? undefined : handleAddInReferenceTo}
              onMessageAssistantFrom={handleMessageAssistantFrom}
              onMessageBeam={handleMessageBeam}
              onMessageBranch={handleMessageBranch}
              onMessageContinue={handleMessageContinue}
              onMessageUpstreamResume={handleMessageUpstreamResume}
              onMessageUpstreamDetach={handleMessageUpstreamDetach}
              onMessageUpstreamDelete={handleMessageUpstreamDelete}
              upstreamResumeMode={resumeInFlight[message.id]}
              onMessageDelete={handleMessageDelete}
              onMessageFragmentsReplace={handleMessageReplaceFragments}
              onMessagePresentationChange={handleMessagePresentationChange}
              onMessageSetRole={handleMessageSetRole}
              onMessageToggleUserFlag={handleMessageToggleUserFlag}
              onMessageTruncate={handleMessageTruncate}
              onReattachAsFile={handleReattachAsFile}
              onTextDiagram={handleTextDiagram}
              onTextImagine={capabilityHasT2I ? handleTextImagine : undefined}
              onTextSpeak={handleTextSpeak}
            />

          );
        },
      )}

      {/* Render ephemerals (sidebar ReAct output widgets) at the bottom */}
      {!!ephemerals?.length && !!conversationHandler && (
        <Ephemerals
          ephemerals={ephemerals}
          conversationHandler={conversationHandler}
          sx={{
            mt: 'auto',
            overflowY: 'auto',
          }}
        />
      )}

    </List>

  </ERCDiffContextProvider>;
}


/**
 * The pane re-renders on focus and layout changes; the list re-renders on its own props and subscriptions only.
 * Props passed to it must stay stable (primitives, constant sx, stable handlers), or the memo breaks silently.
 */
export const ChatMessageListMemo = React.memo(ChatMessageList);
