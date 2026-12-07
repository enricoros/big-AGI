import { describe, test } from 'node:test';
import * as assert from 'node:assert/strict';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { findMatchingOpenAIAutoProvider, findOpenAIAutoProviderById } from '~/modules/llms/vendors/openai/OpenAIHostAutocomplete';

import { iteracomputeHeuristic, iteracomputeModelsToModelDescriptions } from './iteracompute.models';


describe('IteraCompute provider', () => {

  test('heuristic matches only api.iteracompute.com hostnames', () => {
    assert.equal(iteracomputeHeuristic('https://api.iteracompute.com/v1/models'), true);
    assert.equal(iteracomputeHeuristic('https://api.iteracompute.com'), true);
    assert.equal(iteracomputeHeuristic('https://api.iteracompute.com.evil.example/v1/models'), false);
    assert.equal(iteracomputeHeuristic('https://api.openai.com/v1/models'), false);
  });

  test('host autocomplete matches IteraCompute presets', () => {
    const byId = findOpenAIAutoProviderById('iteracompute');
    assert.equal(byId?.label, 'IteraCompute');
    assert.equal(byId?.host, 'https://api.iteracompute.com');
    assert.equal(findMatchingOpenAIAutoProvider('https://api.iteracompute.com')?.id, 'iteracompute');
    assert.equal(findMatchingOpenAIAutoProvider('https://api.iteracompute.com/v1')?.id, 'iteracompute');
  });

  test('filters non-chat media routes and maps chat capabilities, pricing, and reasoning effort', () => {
    const models = iteracomputeModelsToModelDescriptions({
      data: [
        {
          id: 'Auto',
          created: 0,
          context_window: 1000000,
          max_output_tokens: 128000,
          is_free: false,
          pricing: { input: '0.1', cached_input: '0.01', cache_write: null, output: '0.5' },
          reasoning: { supported: true, mandatory: true, supports_enable_disable: false, supported_efforts: ['low'] },
          model_disclosure: {
            vendor: 'IteraCompute',
            model_parameters: {
              limits: { context_tokens: 1000000, max_output_tokens: 128000 },
              features: { tools: true, reasoning: true, vision: true, streaming: true },
            },
          },
        },
        {
          id: 'anthropic/claude-sonnet-5-5',
          created: 1700000000,
          context_window: 1000000,
          max_output_tokens: 128000,
          is_free: false,
          pricing: { input: '2', cached_input: '0.1', cache_write: '2.5', output: '10' },
          reasoning: { supported: true, mandatory: true, supports_enable_disable: false, supported_efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
          model_disclosure: {
            vendor: 'Anthropic',
            request_contract: { gateway_endpoints: ['/v1/chat/completions', '/v1/responses', '/v1/messages'] },
            model_parameters: {
              limits: { context_tokens: 1000000, max_output_tokens: 128000 },
              features: { tools: true, reasoning: true, vision: true, streaming: true },
            },
          },
        },
        {
          id: 'deepseek/deepseek-v4.1-flash-1017',
          context_window: 1048576,
          max_output_tokens: 390000,
          pricing: { input: '0.14', cached_input: '0.006', cache_write: null, output: '0.55' },
          reasoning: { supported: true, mandatory: false, supports_enable_disable: true, supported_efforts: ['low', 'high', 'max'] },
          model_disclosure: {
            vendor: 'DeepSeek',
            request_contract: { gateway_endpoints: ['/v1/chat/completions', '/v1/responses', '/v1/messages'] },
            model_parameters: { features: { tools: true, reasoning: true, vision: true, streaming: true } },
          },
        },
        {
          id: 'openai/gpt-6.2-sol',
          context_window: 922000,
          max_output_tokens: 128000,
          pricing: { input: '2', cached_input: '0.1', cache_write: null, output: '10' },
          reasoning: {},
          model_disclosure: {
            vendor: 'OpenAI',
            request_contract: { gateway_endpoints: ['/v1/chat/completions', '/v1/responses', '/v1/messages'] },
            model_parameters: { features: { tools: true, reasoning: true, vision: true, streaming: true } },
          },
        },
        {
          id: 'kling/kling-3.0-omni',
          model_disclosure: {
            request_contract: { gateway_endpoints: ['/v1/videos', '/v1/videos/{video_id}'] },
            model_parameters: { features: { streaming: false } },
          },
        },
        {
          id: 'openai/gpt-image-2.6-flare',
          model_disclosure: {
            request_contract: { gateway_endpoints: ['/v1/images/generations', '/v1/images/edits'] },
            model_parameters: { features: { streaming: false } },
          },
        },
        {
          id: 'qwen/qwen-audio-3.0-tts-flash',
          model_disclosure: {
            request_contract: { gateway_endpoints: ['/v1/audio/speech'] },
            model_parameters: { features: { streaming: true } },
          },
        },
      ],
    });

    assert.deepEqual(models.map(m => m.id), [
      'Auto',
      'anthropic/claude-sonnet-5-5',
      'deepseek/deepseek-v4.1-flash-1017',
      'openai/gpt-6.2-sol',
    ]);

    const autoModel = models[0];
    assert.equal(autoModel.label, 'IteraCompute Auto');
    assert.equal(autoModel.contextWindow, 1000000);
    assert.equal(autoModel.maxCompletionTokens, 128000);
    assert.deepEqual(autoModel.chatPrice, { input: 0.1, output: 0.5, cache: { read: 0.01 } });
    assert.deepEqual(autoModel.parameterSpecs, [{ paramId: 'llmVndOaiEffort', enumValues: ['low'] }]);

    const sonnet = models[1];
    assert.equal(sonnet.label, 'Claude Sonnet 5 5');
    assert.deepEqual(sonnet.chatPrice, { input: 2, output: 10, cache: { read: 0.1, write: 2.5 } });
    assert.deepEqual(sonnet.interfaces, [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning]);

    const deepseek = models[2];
    assert.deepEqual(deepseek.parameterSpecs, [{ paramId: 'llmVndOaiEffort', enumValues: ['none', 'low', 'high', 'max'] }]);

    const gpt62 = models[3];
    assert.equal(gpt62.parameterSpecs, undefined);
    assert.ok(gpt62.interfaces.includes(LLM_IF_OAI_Reasoning));
  });

});
