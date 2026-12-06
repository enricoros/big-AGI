import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { ModelDescription_schema } from '../../llm.server.types';
import { uncensoredLabsHeuristic, uncensoredLabsModelsToModelDescriptions } from './uncensoredlabs.models';


describe('uncensoredLabsHeuristic', () => {

  test('matches uncensoredlabs.dev hosts and rejects spoofed domains', () => {
    assert.equal(uncensoredLabsHeuristic('https://uncensoredlabs.dev/v1/models'), true);
    assert.equal(uncensoredLabsHeuristic('https://uncensoredlabs.dev'), true);
    assert.equal(uncensoredLabsHeuristic('uncensoredlabs.dev'), true);
    assert.equal(uncensoredLabsHeuristic('https://api.uncensoredlabs.dev/v1/models'), true);

    assert.equal(uncensoredLabsHeuristic('https://uncensoredlabs.dev.evil.example/v1/models'), false);
    assert.equal(uncensoredLabsHeuristic('https://evil.example/uncensoredlabs.dev/v1/models'), false);
    assert.equal(uncensoredLabsHeuristic('https://api.openai.com/v1/models'), false);
    assert.equal(uncensoredLabsHeuristic(''), false);
  });

});


describe('uncensoredLabsModelsToModelDescriptions', () => {

  test('maps live /v1/models rows: nano-USD pricing, capabilities, vision absence, effort ladders', () => {
    const wire = {
      object: 'list',
      data: [
        {
          id: 'deepseek-v4.1-flash-1017-abliterated',
          object: 'model',
          owned_by: 'DeepSeek',
          name: 'DeepSeek V4.1 Flash 1017 Abliterated',
          classification: 'abliterated',
          description: 'Abliterated model weights.',
          context_length: 1048576,
          max_output_tokens: 131072,
          pricing: {
            input_nano_per_million: '120000000',
            cached_nano_per_million: '19000000',
            output_nano_per_million: '450000000',
          },
          capabilities: ['text', 'streaming', 'tools', 'images'],
          reasoning_efforts: ['none', 'low', 'high', 'max'],
          status: 'available',
        },
        {
          id: 'glm-5.3-abliterated',
          object: 'model',
          owned_by: 'Zhipu AI',
          name: 'GLM-5.3 Abliterated',
          classification: 'abliterated',
          description: 'Abliterated model weights.',
          context_length: 1048576,
          max_output_tokens: 131072,
          pricing: {
            input_nano_per_million: '1000000000',
            cached_nano_per_million: '150000000',
            output_nano_per_million: '2000000000',
          },
          capabilities: ['text', 'streaming', 'tools'],
          reasoning_efforts: ['low', 'high', 'max'],
          status: 'available',
        },
        {
          id: 'minimax-m3.1-flash',
          object: 'model',
          owned_by: 'MiniMax',
          name: 'MiniMax M3.1 Flash',
          classification: 'standard',
          description: 'Standard original model weights.',
          context_length: 1048576,
          max_output_tokens: 512000,
          pricing: {
            input_nano_per_million: '20000000',
            cached_nano_per_million: '2000000',
            output_nano_per_million: '80000000',
          },
          capabilities: ['text', 'streaming', 'tools', 'images'],
          reasoning_efforts: ['low', 'high', 'max'],
          status: 'available',
        },
      ],
    };

    const models = uncensoredLabsModelsToModelDescriptions(wire);
    assert.equal(models.length, 3);

    // every output must satisfy the server ModelDescription_schema
    for (const m of models)
      ModelDescription_schema.parse(m);

    const [ds, glm, mm] = models;

    assert.equal(ds.id, 'deepseek-v4.1-flash-1017-abliterated');
    assert.equal(ds.label, 'DeepSeek V4.1 Flash 1017 Abliterated');
    assert.equal(ds.contextWindow, 1048576);
    assert.equal(ds.maxCompletionTokens, 131072);
    assert.deepEqual(ds.interfaces, [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching]);
    assert.deepEqual(ds.parameterSpecs, [{ paramId: 'llmVndOaiEffort', enumValues: ['none', 'low', 'high', 'max'] }]);
    assert.deepEqual(ds.chatPrice, { input: 0.12, output: 0.45, cache: { read: 0.019 } });
    assert.equal(ds.hidden, undefined);

    // glm-5.3-abliterated omits 'images' -> no Vision interface
    assert.equal(glm.id, 'glm-5.3-abliterated');
    assert.deepEqual(glm.interfaces, [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching]);
    assert.deepEqual(glm.parameterSpecs, [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'high', 'max'] }]);
    assert.deepEqual(glm.chatPrice, { input: 1, output: 2, cache: { read: 0.15 } });

    assert.equal(mm.maxCompletionTokens, 512000);
    assert.deepEqual(mm.chatPrice, { input: 0.02, output: 0.08, cache: { read: 0.002 } });
  });

  test('handles edge cases: non-text drop, unavailable hide, unknown effort omit, partial row, free pricing', () => {
    const wire = {
      data: [
        { id: 'embed-only', capabilities: ['embeddings'] },
        { id: 'minimal-row' },
        {
          id: 'unrecognized-effort',
          capabilities: ['text'],
          reasoning_efforts: ['low', 'turbo'],
          status: 'maintenance',
          pricing: { input_nano_per_million: '0', output_nano_per_million: '0', cached_nano_per_million: '0' },
        },
        {
          id: 'reordered-efforts',
          capabilities: ['text'],
          reasoning_efforts: ['max', 'low', 'none'],
        },
      ],
    };

    const models = uncensoredLabsModelsToModelDescriptions(wire);
    assert.equal(models.length, 3);
    assert.deepEqual(models.map(m => m.id), ['minimal-row', 'unrecognized-effort', 'reordered-efforts']);

    const [minimal, unknownEffort, reordered] = models;

    assert.equal(minimal.label, 'minimal-row');
    assert.equal(minimal.contextWindow, null);
    assert.deepEqual(minimal.interfaces, [LLM_IF_OAI_Chat]);
    assert.equal(minimal.chatPrice, undefined);
    assert.equal(minimal.parameterSpecs, undefined);

    // unknown effort level drops parameterSpecs rather than publishing a truncated ladder; non-available status hides the row
    assert.equal(unknownEffort.parameterSpecs, undefined);
    assert.equal(unknownEffort.hidden, true);
    assert.deepEqual(unknownEffort.chatPrice, { input: 'free', output: 'free' });
    assert.equal(unknownEffort.interfaces.includes(LLM_IF_OAI_PromptCaching), false);

    // wire efforts normalized to canonical order
    assert.deepEqual(reordered.parameterSpecs, [{ paramId: 'llmVndOaiEffort', enumValues: ['none', 'low', 'max'] }]);
  });

});
