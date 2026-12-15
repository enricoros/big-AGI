import * as React from 'react';

import { Typography } from '@mui/joy';

import { AixChatGenerateContent_DMessageGuts, aixChatGenerateContent_DMessage_FromConversation } from '~/modules/aix/client/aix.client';
import { aixThrottleUnits } from '~/modules/aix/client/aix.client.throttle';
import { promptMixer } from '~/modules/promptMixer/promptMixer';

import type { Immutable } from '~/common/types/immutable.types';
import { createDMessageTextContent, DMessage, messageFragmentsReduceText, messageWasInterruptedAtStart } from '~/common/stores/chat/chat.message';
import { applyAIBlockStripToFragments } from '~/common/stores/chat/apply/history.apply.ai-block-policies';
import { getVndOaiBeamSandbox } from '~/common/stores/store-ai';
import { messageFailureText } from '~/common/stores/chat/chat.fragments';

import type { BaseInstruction, ExecutionInputState } from './beam.gather.execution';
import { getBeamGatherStripBlockTypes } from '../../store-module-beam';


type ChatGenerateMethods =
  | 's-s0-h0-u0-aN-u'; // sandwiches the existing history and the new proposals in between the System and User prompts of the Instruction

export interface GatherInstruction extends BaseInstruction {
  type: 'gather';
  display?:
    | 'chat-message' /* default */
    | 'character-count'
    | 'mute';
  method: ChatGenerateMethods;
  systemPrompt: string;
  userPrompt: string;
  // evalPrompt?: string;
}


/**
 * Merge Execution: uses a chain of Promises to queue up (cancellable) seuqential instructions.
 */
export async function executeGatherInstruction(_i: GatherInstruction, inputs: ExecutionInputState, prevStepOutput: string): Promise<string> {

  // build the input messages
  if (_i.method !== 's-s0-h0-u0-aN-u')
    throw new Error(`Unsupported Chat Generate method: ${_i.method}`);

  // validate preconditions, to be sure
  if (!inputs.chatMessages.length)
    throw new Error('No conversation history available');
  if (!inputs.rayMessages.length)
    throw new Error('Needs two responses at least');
  for (let rayMessage of inputs.rayMessages)
    if (rayMessage.role !== 'assistant')
      throw new Error('Invalid response role');

  const gatherSystemInstruction = createDMessageTextContent('system', _mixChatGeneratePrompt(_i.systemPrompt, inputs.rayMessages.length, prevStepOutput));
  const chatMessagesWithoutSystem = inputs.chatMessages.filter(_m => (_m.role === 'user' || _m.role === 'assistant'));

  // aN: strip block types from the Alternatives, which cross models (getBeamGatherStripBlockTypes) - #1042
  // Stripping thinking also drops vendor reasoning-continuity sidecars from surviving fragments - #1112
  const gatherStripBlockTypes = getBeamGatherStripBlockTypes();
  const alternativeMessages: Immutable<DMessage[]> = !gatherStripBlockTypes.length
    ? inputs.rayMessages
    : inputs.rayMessages.map((_m) => ({
      ..._m,
      fragments: applyAIBlockStripToFragments(_m.fragments, {
        dropBlockTypes: gatherStripBlockTypes,
        dropReasoningContinuity: gatherStripBlockTypes.includes('aix.thinking'),
      }),
    }));

  const gatherHistory: Immutable<DMessage[]> = [
    // s0-h0-u0
    ...chatMessagesWithoutSystem,
    // aN: every proposal is an assistant message
    // FIXME: there could be an issue with aix.dispatch fusion of assistant messages, and in the future, this should require a
    //        re-encoding or structuring of sorts, e.g.: .map(_m => ({ ..._m, metadata: { ..._m.metadata, asAttachment: true } }))
    ...alternativeMessages,
    // u
    createDMessageTextContent('user', _mixChatGeneratePrompt(_i.userPrompt, inputs.rayMessages.length, prevStepOutput)),
  ];

  // update the UI: the body streams through the fusion's outputDMessage (as a ray's through ray.message);
  // 'mute' and 'character-count' keep the header live (timer, metrics) with a hidden body
  const hideFragments = _i.display === 'mute' || _i.display === 'character-count';
  inputs.publishIntermediateToOutput(hideFragments); // placeholder; the header timer runs from `created`, the merge start
  const onMessageUpdated = (messageOverwriteShallow: AixChatGenerateContent_DMessageGuts, completed: boolean) => {
    // fragments and generator are already immutable (new refs per update) - no deep clone needed
    const { fragments, ...rest } = messageOverwriteShallow;
    Object.assign(inputs.intermediateDMessage, rest);
    if (fragments?.length) {
      inputs.intermediateDMessage.fragments = fragments;
      inputs.intermediateDMessage.updated = Date.now();
    }
    if (completed)
      delete inputs.intermediateDMessage.pendingIncomplete;

    if (!hideFragments || completed) // hidden bodies: no per-token store writes, just the completion
      inputs.publishIntermediateToOutput(hideFragments);
    if (_i.display === 'character-count')
      inputs.updateInstructionComponent(
        <Typography level='body-xs' sx={{ opacity: 0.5 }}>{messageFragmentsReduceText(fragments || []).length} characters</Typography>,
      );
  };

  // stream the gathered message
  return aixChatGenerateContent_DMessage_FromConversation(
    inputs.llmId,
    gatherSystemInstruction,
    gatherHistory,
    'beam-gather', inputs.contextRef,
    {
      // exempt the original input `aN` ray messages from the global send-time block policy
      aiContentPolicyExcludeIds: new Set(inputs.rayMessages.map(_m => _m.id)),
      // ...AixClientOptions
      abortSignal: inputs.chainAbortController.signal,
      oaiContainerShare: getVndOaiBeamSandbox(),
      throttleParallelThreads: aixThrottleUnits(inputs.parallelFusions),
    },
    onMessageUpdated,
  ).then((status) => {

    const clearFragments = messageWasInterruptedAtStart(status.lastDMessage);
    if (clearFragments)
      inputs.intermediateDMessage.fragments = [];

    // re-throw errors, as streamAssistantMessage catches internally
    if (status.outcome === 'aborted') {
      // this message will be discarded as the abort status is checked in the next `catch`
      throw new Error('Instruction Stopped.');
    }
    if (status.outcome === 'failed')
      throw new Error(messageFailureText(status.lastDMessage.fragments) || 'Unknown error');

    // Proceed to the next step
    return messageFragmentsReduceText(inputs.intermediateDMessage.fragments); // returns the PipedValueType
  });
}


function _mixChatGeneratePrompt(prompt: string, raysReady: number, prevStepOutput: string): string {
  return promptMixer.oneShot(prompt, {
    '{{N}}': raysReady.toString(),
    '{{PrevStepOutput}}': prevStepOutput,
  });
}