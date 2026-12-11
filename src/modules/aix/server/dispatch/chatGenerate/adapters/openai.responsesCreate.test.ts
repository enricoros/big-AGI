/// <reference types="node" />

// The OpenAI Responses request in and out of persistent reasoning, against what api.openai.com refuses.
//
// Why: the mode has rules of its own, each a 400 on a user's chat. They were measured on 2026-12-11
// (kb/modules/LLM-openai-responses.md, "Persistent reasoning") and the feature is in beta: when a rule here no longer
// matches the API, `tools/develop/aix-protocol-lab` runs the same chain live (`chain openai-responses persist --live`).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { type AixAPI_Model, type AixAPIChatGenerate_Request, type AixMessages_ChatMessage, type AixMessages_ModelMessage, AixWire_API } from '../../../api/aix.wiretypes';

import { aixToOpenAIResponses } from './openai.responsesCreate';


// the conversation's deadline item as the API issued it, with a field this build does not know
const DEADLINE_ITEM = { type: 'reasoning_deadline' as const, id: 'rd_1', deadline: '2026-12-12T21:45:42Z', reason: 'activated', issued_by: 'a later API version' };

type ModelPart = AixMessages_ModelMessage['parts'][number];
const user = (text: string): AixMessages_ChatMessage => ({ role: 'user', parts: [{ pt: 'text', text }] });
const assistant = (...parts: ModelPart[]): AixMessages_ChatMessage => ({ role: 'model', parts });
const reasoning = { pt: 'ma', aType: 'reasoning', aText: '', _vnd: { openai: { reasoningItem: { id: 'rs_1', encryptedContent: 'gAAAA' } } } } satisfies ModelPart;
const answer = { pt: 'text', text: '391' } satisfies ModelPart;
const call = { pt: 'tool_invocation', id: 'call_1', invocation: { type: 'function_call', name: 'get_weather', args: '{"city":"Paris"}' } } satisfies ModelPart;
const result = { pt: 'tool_response', id: 'call_1', response: { type: 'function_call', name: 'get_weather', result: 'sunny' }, error: false } satisfies ModelPart;

const FORCED_CALL: Pick<AixAPIChatGenerate_Request, 'tools' | 'toolsPolicy'> = {
  tools: [{ type: 'function_call', function_call: { name: 'get_weather', description: 'Weather of a city', input_schema: { properties: { city: { type: 'string' } }, required: ['city'] } } }],
  toolsPolicy: { type: 'any' },
};

function request(model: Partial<AixAPI_Model>, history: AixMessages_ChatMessage[], tools: Pick<AixAPIChatGenerate_Request, 'tools' | 'toolsPolicy'> = {}) {
  // the model as the server receives it: through the schema the router validates it with
  const sent = AixWire_API.Model_schema.parse({ id: 'gpt-6.3-astra', acceptsOutputs: ['text'], temperature: null, vndOaiResponsesAPI: true, ...model });
  const body = aixToOpenAIResponses('openai', sent, { systemMessage: null, chatSequence: history, ...tools }, true, false);
  return { ...body, input: body.input as { type?: string, role?: string }[], toolTypes: (body.tools ?? []).map(tool => tool.type) };
}


describe('OpenAI Responses: persistent reasoning', () => {

  // 400 "Omit reasoning.effort when selecting persistent reasoning." and 400 "Include a hosted clock ({"type":"clock"}) in tools"
  test('in the mode: no effort next to it, and the clock even when a tool call is forced', () => {
    const body = request({ vndOaiPersistent: '24h', reasoningEffort: 'high', vndOaiWebSearchContext: 'medium' }, [user('Weather in Paris?')], FORCED_CALL);
    // the summaries and the retained reasoning of an effort level are asked for too: a turn can run for minutes
    assert.deepEqual(body.reasoning, { experimental: { persistent: { deadline: '24h' } }, summary: 'detailed', context: 'all_turns' });
    assert.deepEqual(body.toolTypes, ['function', 'clock']); // the forced call drops the hosted search, never the clock
  });

  // 400 "Use a configuration_update to switch to persistent reasoning after the first request." without it; the API issued
  // it as the first item of the first reply, whatever that reply was
  for (const [reply, parts] of Object.entries({ 'reasoning then text': [reasoning, answer], 'text alone': [answer], 'a tool call': [call, result] }))
    test(`in the mode: the deadline goes back as issued, before all of the first reply (${reply})`, () => {
      const { input } = request({ vndOaiPersistent: '24h', vndOaiPersistentDeadlineItem: DEADLINE_ITEM }, [user('First.'), assistant(...parts), user('Second.'), assistant(answer), user('Third.')]);
      assert.deepEqual(input[1], DEADLINE_ITEM); // whole: with the field this build does not know
      assert.deepEqual(input.map(item => item.type === 'message' ? item.role : item.type).filter(kind => kind === 'user' || kind === 'reasoning_deadline').slice(0, 3), ['user', 'reasoning_deadline', 'user']);
    });

  // 400 "Include a hosted clock ... when using persistent reasoning", on every model: a deadline item in the input puts the
  // conversation in the mode, so a chat can leave it only if nothing of the mode is sent
  test('out of the mode: neither the deadline nor the clock is sent, and the effort is', () => {
    const body = request({ reasoningEffort: 'high', vndOaiPersistentDeadlineItem: DEADLINE_ITEM }, [user('First.'), assistant(reasoning, answer), user('Second.')]);
    assert.ok(!body.input.some(item => item.type === 'reasoning_deadline') && !body.toolTypes.includes('clock'));
    assert.equal(body.reasoning?.effort, 'high');
  });

});
