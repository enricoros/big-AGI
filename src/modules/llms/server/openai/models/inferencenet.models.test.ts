import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { inferenceNetHeuristic, inferenceNetModelsToModelDescriptions } from './inferencenet.models';


describe('inferenceNetHeuristic', () => {

  test('matches api.inference.net hosts only', () => {
    assert.equal(inferenceNetHeuristic('https://api.inference.net/v1/models'), true);
    assert.equal(inferenceNetHeuristic('https://api.inference.net'), true);
    assert.equal(inferenceNetHeuristic('https://api.openai.com/v1/models'), false);
    assert.equal(inferenceNetHeuristic('https://inference.baseten.co/v1/models'), false);
  });

});


describe('inferenceNetModelsToModelDescriptions', () => {

  test('maps modalities, tools, reasoning efforts, context, and per-million pricing with cache read', () => {
    const models = inferenceNetModelsToModelDescriptions({
      data: [
        {
          id: 'moonshotai/kimi-k3.1-pro',
          object: 'model',
          context_length: 1048576,
          max_completion_tokens: 1048576,
          supports_tools: true,
          reasoning_efforts: ['none', 'low', 'high', 'max'],
          input_modalities: ['text', 'image'],
          output_modalities: ['text'],
          supported_endpoints: ['chat', 'responses', 'messages'],
          pricing: {
            prompt: '0.000001800000',
            completion: '0.000009000000',
            input_cache_read: '0.000000198000',
          },
        },
        {
          id: 'inference-net/schematron-v2-turbo',
          object: 'model',
          context_length: 128000,
          max_output_tokens: 8192,
          supports_tools: false,
          input_modalities: ['text'],
          output_modalities: ['text'],
          supported_endpoints: ['chat'],
          pricing: {
            prompt: '0.000000030000',
            completion: '0.000000150000',
          },
        },
      ],
    });

    assert.equal(models.length, 2);

    const [schematron, kimi] = models;
    assert.equal(schematron.id, 'inference-net/schematron-v2-turbo');
    assert.equal(schematron.contextWindow, 128000);
    assert.equal(schematron.maxCompletionTokens, 8192);
    assert.deepEqual(schematron.interfaces, [LLM_IF_OAI_Chat]);
    assert.deepEqual(schematron.chatPrice, { input: 0.03, output: 0.15 });
    assert.equal(schematron.parameterSpecs, undefined);

    assert.equal(kimi.id, 'moonshotai/kimi-k3.1-pro');
    assert.equal(kimi.contextWindow, 1048576);
    assert.equal(kimi.maxCompletionTokens, 1048576);
    assert.deepEqual(kimi.interfaces, [
      LLM_IF_OAI_Chat,
      LLM_IF_OAI_Vision,
      LLM_IF_OAI_Fn,
      LLM_IF_OAI_Reasoning,
      LLM_IF_OAI_PromptCaching,
    ]);
    assert.deepEqual(kimi.parameterSpecs, [
      { paramId: 'llmVndOaiEffort', enumValues: ['none', 'low', 'high', 'max'] },
    ]);
    assert.deepEqual(kimi.chatPrice, {
      input: 1.8,
      output: 9,
      cache: { read: 0.198 },
    });
  });

  test('filters non-chat models and tolerates missing optional fields', () => {
    const models = inferenceNetModelsToModelDescriptions({
      data: [
        { id: 'minimal-chat-model' },
        { id: 'embed-only', output_modalities: ['embedding'], supported_endpoints: ['embeddings'] },
        { id: 'messages-only', output_modalities: ['text'], supported_endpoints: ['messages'] },
      ],
    });

    assert.equal(models.length, 1);
    assert.equal(models[0].id, 'minimal-chat-model');
    assert.equal(models[0].contextWindow, null);
    assert.equal(models[0].chatPrice, undefined);
    assert.deepEqual(models[0].interfaces, [LLM_IF_OAI_Chat]);
  });

});
