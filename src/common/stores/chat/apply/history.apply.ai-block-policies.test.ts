/// <reference types="node" />

// AI content policies: which blocks of a chat go to the model (Chat) and which stay in storage (Save).
// Run: `NODE_ENV=development npx tsx --test src/common/stores/chat/apply/history.apply.ai-block-policies.test.ts`

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import type { Immutable } from '../../../types/immutable.types';
import { useAIPreferencesStore } from '../../store-ai';

import { createDMessageFromFragments, DMessage } from '../chat.message';
import { create_FunctionCallInvocation_ContentFragment, create_FunctionCallResponse_ContentFragment, createModelAuxVoidFragment, createTextContentFragment, createZyncAssetReferenceAttachmentFragment, createZyncAssetReferenceContentFragment, DMessageFragment, isContentFragment, isToolInvocationPart, isToolResponsePart, isVoidThinkingFragment } from '../chat.fragments';

import { applyAIBlockPoliciesToMessages, applyAIBlockStripToFragments, getAIContentBlockTypeForFragment } from './history.apply.ai-block-policies';


const text = () => createTextContentFragment('words');
const reasoning = () => createModelAuxVoidFragment('reasoning', 'a thought');
const madeImage = () => createZyncAssetReferenceContentFragment('asset-made', undefined, 'image');
const attachedImage = () => createZyncAssetReferenceAttachmentFragment('photo.png', '', 'asset-attached', undefined, 'image');
const call = (id: string) => create_FunctionCallInvocation_ContentFragment(id, 'fn', '{}');
const result = (id: string) => create_FunctionCallResponse_ContentFragment(id, false, 'fn', 'ok', 'upstream');

const user = (...fragments: DMessageFragment[]) => createDMessageFromFragments('user', fragments);
const ai = (...fragments: DMessageFragment[]) => createDMessageFromFragments('assistant', fragments);

/** What is left of each message, a letter per fragment: t text, r reasoning, i image, c call, o result. */
function shape(messages: Immutable<DMessage[]>): string[] {
  return messages.map(message => message.fragments.map(fragment => {
    if (isVoidThinkingFragment(fragment as DMessageFragment)) return 'r';
    if (getAIContentBlockTypeForFragment(fragment) === 'aix.images') return 'i';
    if (isContentFragment(fragment) && isToolInvocationPart(fragment.part)) return 'c';
    if (isContentFragment(fragment) && isToolResponsePart(fragment.part)) return 'o';
    return 't';
  }).join(''));
}

const { setBlockPolicy, resetToDefaults } = useAIPreferencesStore.getState();


describe('AI content policies on a message list', () => {

  beforeEach(() => resetToDefaults());

  it('returns the list it was given when nothing is removed, so the caller can skip the write', () => {
    const messages = [user(attachedImage(), text()), ai(reasoning(), text(), madeImage())];
    assert.equal(applyAIBlockPoliciesToMessages(messages, 'send'), messages);
    assert.equal(applyAIBlockPoliciesToMessages(messages, 'store'), messages);
  });

  it('Save removes from AI messages only, and its window counts AI messages only', () => {
    setBlockPolicy('aix.thinking', { store: 'store-last-msgs:1' });
    setBlockPolicy('aix.images', { store: 'discard' });
    const messages = [user(attachedImage(), text()), ai(reasoning(), text(), madeImage()), user(text()), ai(reasoning(), text()), user(attachedImage())];

    const saved = applyAIBlockPoliciesToMessages(messages, 'store');

    // the user's images stay (their data); the two user messages after the last reply do not push it out of the window
    assert.deepEqual(shape(saved), ['it', 't', 't', 'rt', 'i']);
    assert.equal(saved[0], messages[0]);
    assert.equal(saved[3], messages[3]);
  });

  it('Chat removes from user and AI messages, and its window counts every message', () => {
    const messages = [user(attachedImage(), text()), ai(text(), madeImage()), user(text())];

    setBlockPolicy('aix.images', { send: 'send-last-msgs:2' });
    assert.deepEqual(shape(applyAIBlockPoliciesToMessages(messages, 'send')), ['t', 'ti', 't']);

    // the other window skips the messages that have no image
    setBlockPolicy('aix.images', { send: 'send-last-msgs-with:2' });
    assert.equal(applyAIBlockPoliciesToMessages(messages, 'send'), messages);
  });

  it('a message left with nothing is dropped from the request only when asked', () => {
    setBlockPolicy('aix.images', { send: 'none' });
    const messages = [user(attachedImage()), ai(text())];
    assert.deepEqual(shape(applyAIBlockPoliciesToMessages(messages, 'send', { dropEmptyMessages: true })), ['t']);
    assert.deepEqual(shape(applyAIBlockPoliciesToMessages(messages, 'send')), ['', 't']);
  });

  it('excluded messages pass whole and take no place in the window (the inputs of a Beam merge)', () => {
    setBlockPolicy('aix.images', { send: 'send-last-msgs-with:1' });
    const ray1 = ai(text(), madeImage());
    const ray2 = ai(text(), madeImage());
    const messages = [user(attachedImage(), text()), ai(text(), madeImage()), user(attachedImage(), text()), ray1, ray2];

    // the one message of the window is the last of the chat, not a ray
    const excluded = applyAIBlockPoliciesToMessages(messages, 'send', { excludeMessageIds: new Set([ray1.id, ray2.id]) });
    assert.deepEqual(shape(excluded), ['t', 't', 'it', 'ti', 'ti']);

    assert.deepEqual(shape(applyAIBlockPoliciesToMessages(messages, 'send')), ['t', 't', 't', 't', 'ti']);
  });

  it('a call and its result leave together when the window is in messages', () => {
    setBlockPolicy('aix.tools', { send: 'send-last-msgs-with:1' });
    const messages = [ai(call('1'), result('1'), text()), user(text()), ai(call('2'), result('2'), text())];
    assert.deepEqual(shape(applyAIBlockPoliciesToMessages(messages, 'send')), ['t', 't', 'cot']);
  });

  it('a policy value this build does not know keeps everything', () => {
    setBlockPolicy('aix.tools', { send: 'send-newest-runs:1' as any });
    const messages = [ai(call('1'), result('1'), text()), ai(call('2'), result('2'), text())];
    assert.equal(applyAIBlockPoliciesToMessages(messages, 'send'), messages);
  });

});


describe('AI content strip at a context boundary', () => {

  it('removes the listed blocks, and the vendor reasoning state of the fragments that stay', () => {
    const plain = text();
    const fromOpenAI = { ...text(), vendorState: { openai: { reasoningItem: { id: 'rs_1', encryptedContent: 'opaque' } }, other: { kept: true } } };
    const fromGemini = { ...text(), vendorState: { gemini: { thoughtSignature: 'opaque' } } };

    const stripped = applyAIBlockStripToFragments([reasoning(), plain, fromOpenAI, fromGemini], { dropBlockTypes: ['aix.thinking'], dropReasoningContinuity: true });

    assert.equal(stripped.length, 3);
    assert.equal(stripped[0], plain);
    assert.deepEqual('vendorState' in stripped[1] && stripped[1].vendorState, { other: { kept: true } });
    assert.equal('vendorState' in stripped[2], false);
  });

});
