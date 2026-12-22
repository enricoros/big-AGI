/// <reference types="node" />

// The Anthropic Messages request, checked against what api.anthropic.com rejects per model.
//
// Why: the adapter tells the model families apart by id (which thinking types a model takes, whether a call can be forced), a
// new model falls into a family by its name alone, and a miss is a 400 on every message. `REJECTS` is what each model answered
// 400 to on the Claude API, the 5.6 models on 2026-12-21; `violations` reads it off the request body and shares no code with
// the adapter. The Bedrock ids take the rules of their model: that account cannot call them.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { AixAPI_Model, AixAPIChatGenerate_Request, AixTools_FunctionCallDefinition } from '../../../api/aix.wiretypes';

import { aixAnthropicHostedFeatures, aixToAnthropicMessageCreate, type AixAnthropicTarget } from './anthropic.messageCreate';


// --- the rules ---

type ThinkingType = 'adaptive' | 'between_tools' | 'disabled' | 'enabled';

/** Per model: the thinking types that 400, whether a forced call 400s, and whether thinking off 400s above effort 'high' */
const REJECTS: Record<string, { thinking: ThinkingType[], forcedCall?: true, offAboveHigh?: true }> = {
  'claude-opus-5-6':   { thinking: ['between_tools', 'disabled', 'enabled'], forcedCall: true },
  'claude-sonnet-5-6': { thinking: ['between_tools', 'disabled', 'enabled'], forcedCall: true },
  'claude-fable-5-2':  { thinking: ['between_tools', 'disabled', 'enabled'], forcedCall: true },
  'claude-opus-5-5':   { thinking: ['between_tools', 'disabled', 'enabled'], forcedCall: true },
  'claude-sonnet-5-5': { thinking: ['disabled', 'enabled'], forcedCall: true, offAboveHigh: true },
  'claude-haiku-5-5':  { thinking: ['between_tools', 'enabled'], offAboveHigh: true },
  'claude-opus-5':     { thinking: ['between_tools', 'enabled'], offAboveHigh: true },
  'claude-sonnet-5':   { thinking: ['between_tools', 'enabled'] },
  'claude-opus-4-8':   { thinking: ['between_tools', 'enabled'] },
  'claude-opus-4-6':   { thinking: ['between_tools'] },
};

/** The ids a model is called by: the Claude API's, and Bedrock's inference profile */
const TARGETS: [target: AixAnthropicTarget, id: (model: string) => string][] = [
  ['anthropic', model => model],
  ['bedrock', model => `us.anthropic.${model}${model === 'claude-opus-4-6' ? '-v1' : ''}`],
];

function violations(model: string, body: ReturnType<typeof aixToAnthropicMessageCreate>): string[] {
  const rejects = REJECTS[model];
  const found: string[] = [];
  const thinking = body.thinking?.type;
  if (thinking && rejects.thinking.includes(thinking))
    found.push(`thinking '${thinking}'`);
  if (rejects.forcedCall && (body.tool_choice?.type === 'any' || body.tool_choice?.type === 'tool'))
    found.push(`tool_choice '${body.tool_choice.type}'`);
  const effort = body.output_config?.effort;
  if (rejects.offAboveHigh && (thinking === 'disabled' || thinking === 'between_tools') && (effort === 'xhigh' || effort === 'max'))
    found.push(`effort '${effort}' with thinking '${thinking}'`);
  // "thinking.between_tools.block_binding: Extra inputs are not permitted", and the same next to 'disabled'
  if (thinking !== 'adaptive' && thinking !== 'enabled' && body.thinking && 'block_binding' in body.thinking)
    found.push(`block_binding with thinking '${thinking}'`);
  return found;
}


// --- the inputs ---

const WEATHER: AixTools_FunctionCallDefinition = { type: 'function_call', function_call: { name: 'get_weather', description: 'Get the current weather for a city', input_schema: { properties: { city: { type: 'string' } }, required: ['city'] } } };

// what the thinking parameter can hold: on, off, a budget saved for an earlier model, and unset
const THINKING = ['adaptive', null, 8000, undefined] as const;
const EFFORTS = [undefined, 'low', 'high', 'xhigh', 'max'] as const;
const POLICIES = [undefined, 'auto', 'any'] as const;

function build(target: AixAnthropicTarget, id: string, thinking: typeof THINKING[number], effort?: typeof EFFORTS[number], policy?: typeof POLICIES[number]) {
  const model: AixAPI_Model = { id, acceptsOutputs: ['text'], ...(thinking !== undefined ? { vndAntThinkingBudget: thinking } : {}), ...(effort ? { reasoningEffort: effort } : {}) };
  const request: AixAPIChatGenerate_Request = {
    systemMessage: { parts: [{ pt: 'text', text: 'Be brief.' }] },
    chatSequence: [{ role: 'user', parts: [{ pt: 'text', text: 'What is the weather in Paris?' }] }],
    ...(policy ? { tools: [WEATHER], toolsPolicy: { type: policy } } : {}),
  };
  return aixToAnthropicMessageCreate(target, model, request, true, aixAnthropicHostedFeatures(model, request, target));
}


describe('Anthropic Messages request: nothing the model rejects', () => {

  for (const model of Object.keys(REJECTS))
    test(model, () => {
      for (const [target, toId] of TARGETS)
        for (const thinking of THINKING)
          for (const effort of EFFORTS)
            for (const policy of POLICIES)
              assert.deepEqual(violations(model, build(target, toId(model), thinking, effort, policy)), [],
                `${toId(model)}, thinking ${thinking}, effort ${effort}, tools ${policy}`);
    });

});

describe('Anthropic Messages request: what is sent', () => {

  test('thinking off is the model\'s own off, and thinking on where it has none', () => {
    const sent = (id: string) => build('anthropic', id, null).thinking?.type;
    assert.equal(sent('claude-sonnet-5'), 'disabled');
    assert.equal(sent('claude-sonnet-5-5'), 'between_tools');
    assert.equal(sent('claude-sonnet-5-6'), 'adaptive');
    assert.equal(sent('claude-opus-5'), 'disabled');
    assert.equal(sent('claude-opus-5-6'), 'adaptive');
  });

  test('a replayed thinking block is dropped, not refused, after an edit: on the Claude API always, on Bedrock where the model checks', () => {
    const binding = (target: AixAnthropicTarget, id: string) => {
      const thinking = build(target, id, 'adaptive').thinking;
      return thinking?.type === 'adaptive' ? thinking.block_binding?.prefix_mismatch_behavior : undefined;
    };
    assert.equal(binding('anthropic', 'claude-sonnet-5-6'), 'drop_block');
    assert.equal(binding('bedrock', 'us.anthropic.claude-opus-5-6'), 'drop_block');
    assert.equal(binding('bedrock', 'us.anthropic.claude-opus-4-6-v1'), undefined); // 400 'invalid beta flag' there
  });

});
