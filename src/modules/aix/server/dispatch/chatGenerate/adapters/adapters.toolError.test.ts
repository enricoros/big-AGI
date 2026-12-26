/// <reference types="node" />

// A failed tool call has to reach the model as failed: the Responses wires have no error field, so it travels in the output text.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { type AixAPI_Model, type AixMessages_ChatMessage, AixWire_API } from '../../../api/aix.wiretypes';

import { aixToOpenAIResponses } from './openai.responsesCreate';
import { aixToXAIResponses } from './xai.responsesCreate';


const history = (error: boolean | string, result: string): AixMessages_ChatMessage[] => [
  { role: 'user', parts: [{ pt: 'text', text: 'Weather in Paris?' }] },
  {
    role: 'model', parts: [
      { pt: 'tool_invocation', id: 'call_1', invocation: { type: 'function_call', name: 'get_weather', args: '{"city":"Paris"}' } },
      { pt: 'tool_response', id: 'call_1', response: { type: 'function_call', name: 'get_weather', result }, error },
    ],
  },
];

const model = (id: string) => AixWire_API.Model_schema.parse({ id, acceptsOutputs: ['text'], temperature: null, vndOaiResponsesAPI: true });

const adapters = {
  'OpenAI Responses': (chatSequence: AixMessages_ChatMessage[]) =>
    aixToOpenAIResponses('openai', model('gpt-6.3-astra') as AixAPI_Model, { systemMessage: null, chatSequence }, true, false),
  'xAI Responses': (chatSequence: AixMessages_ChatMessage[]) =>
    aixToXAIResponses(model('grok-4') as AixAPI_Model, { systemMessage: null, chatSequence }, true, false),
};

for (const [name, convert] of Object.entries(adapters))
  describe(`${name}: tool result errors`, () => {

    const output = (error: boolean | string, result: string) => {
      const input = convert(history(error, result)).input as { type?: string, output?: string }[];
      return input.find(item => item.type === 'function_call_output')?.output;
    };

    test('an error message is kept, even with no output', () => {
      assert.equal(output('timed out', ''), '[ERROR] timed out - ');
      assert.equal(output('timed out', 'partial'), '[ERROR] timed out - partial');
    });

    test('a bare error flag marks the output', () => {
      assert.equal(output(true, 'boom'), '[ERROR] boom');
    });

    test('a successful result is sent unchanged', () => {
      assert.equal(output(false, 'sunny'), 'sunny');
    });

  });
