import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LLM_IF_HOTFIX_NoStream, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { listModelsRunDispatch } from '../../listModels.dispatch';
import { ModelDescription_schema } from '../../llm.server.types';
import { gmiCloudHeuristic, gmiCloudModelsToModelDescriptions } from './gmicloud.models';


// trimmed from the live listing (2026-12-14): a tiered standard row and the real schema v2.4 row
const standardTiered = {
  id: 'openai/gpt-6.2-astra',
  name: 'gpt-6.2-astra',
  created: 1765400000,
  context_length: 1050000,
  quantization: 'fp8',
  owned_by: 'GMI Cloud',
  discount_to_user: 0.4,
  pricing: {
    prompt: '0.000002000',
    completion: 0.000015, // numbers appear beside strings
    request: '0',
    image: '0',
    input_cache_read: '0.000000200',
    input_cache_write: '0.000000250',
    input_cache_write_1h: '0',
    overrides: [{ min_prompt_tokens: 272000, prompt: '0.000004000', completion: '0.000030000', input_cache_read: '0.000000400', input_cache_write: '0.000000500' }],
  },
};

const schemaV24 = {
  id: 'gmicloud/Ripple-65B-Preview',
  name: 'ricursiveAI/Ripple-65B-Preview',
  description: 'Ripple-65B-Preview by ricursiveAI, a 65B reasoning model with native tool calling, served in FP8.',
  is_ready: true,
  quantization: 'bf16',
  schema_version: '2.4',
  input_modalities: [
    {
      type: 'text',
      pricing: [{ type: 'prompt', cost_usd: '0.000000200', unit: 'token' }, { type: 'cached_prompt', cost_usd: '0.000000050', unit: 'token' }],
      supported_inputs: { max_context_length: { unit: 'token', value: 1048576 } },
    },
    { type: 'image' },
  ],
  output_modalities: [{
    type: 'text',
    max_length: { value: 131072 },
    streaming: true,
    pricing: [{ type: 'completion', cost_usd: '0.000000600', unit: 'token' }],
    supported_parameters: { max_tokens: { max: 16384, min: 1, type: 'integer' }, reasoning: { type: 'boolean' }, tools: { type: 'boolean' } },
  }],
};


test('gmiCloudHeuristic matches direct, uppercase and proxy GMI hosts, and rejects spoofs', () => {
  for (const host of [
    'https://api.gmi-serving.com',
    'https://API.GMI-SERVING.COM/v1',
    'api.gmi-serving.com',
    'https://gateway.example/proxy/api.gmi-serving.com/v1',
  ])
    assert.equal(gmiCloudHeuristic(host), true, host);

  for (const host of [
    '',
    undefined,
    'https://notgmi-serving.com/v1',
    'https://api.gmi-serving.com.evil.example/v1',
    'https://gateway.example/proxy/notgmi-serving.com/v1',
    'https://api.openai.com/v1',
  ])
    assert.equal(gmiCloudHeuristic(host), false, String(host));
});


test('GMI Cloud dispatch handles direct and proxy hosts and survives malformed entries before generic sorting', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    object: 'list',
    data: [null, {}, { id: 2 }, standardTiered],
  }));

  const list = async (oaiHost: string) => {
    const { models } = await listModelsRunDispatch({ dialect: 'openai', oaiHost, oaiKey: 'test', oaiOrg: '' });
    return models;
  };

  const direct = await list('https://api.gmi-serving.com');
  assert.equal(direct.length, 1);
  assert.equal(direct[0].id, standardTiered.id);
  assert.equal(direct[0].label, 'gpt-6.2-astra');
  assert.equal(direct[0].contextWindow, 1050000);
  assert.deepEqual(await list('https://gateway.example/proxy/api.gmi-serving.com/v1'), direct);
});


test('GMI Cloud standard row: long-context overrides normalize, sort, merge duplicates and tier all four prices', () => {
  const [model] = gmiCloudModelsToModelDescriptions({
    object: 'list',
    data: [{
      ...standardTiered,
      pricing: {
        ...standardTiered.pricing,
        overrides: [
          { min_prompt_tokens: 0, prompt: '0.000099000' },
          { min_prompt_tokens: -5, prompt: '0.000099000' },
          { min_prompt_tokens: 50.5, prompt: '0.000099000' },
          { min_prompt_tokens: 512000, prompt: '0.000006000' },
          { min_prompt_tokens: 272000, prompt: '0.000004000', completion: '0.000030000' },
          { min_prompt_tokens: 272000, input_cache_read: '0.000000400', input_cache_write: '0.000000500' },
        ],
      },
    }],
  });

  assert.deepEqual(model.chatPrice, {
    input: [{ upTo: 272000, price: 2 }, { upTo: 512000, price: 4 }, { upTo: null, price: 6 }],
    output: [{ upTo: 272000, price: 15 }, { upTo: 512000, price: 30 }, { upTo: null, price: 30 }],
    cache: {
      read: [{ upTo: 272000, price: 0.2 }, { upTo: 512000, price: 0.4 }, { upTo: null, price: 0.4 }],
      write: [{ upTo: 272000, price: 0.25 }, { upTo: 512000, price: 0.5 }, { upTo: null, price: 0.5 }],
    },
  });
  assert.deepEqual(model.interfaces, [LLM_IF_OAI_Chat, LLM_IF_OAI_PromptCaching]);
  assert.equal(model.description, 'Served FP8-quantized.');
  assert.equal(ModelDescription_schema.safeParse(model).success, true);
});


test('GMI Cloud pricing validation: rejects negative/malformed/overflowing prices, preserves free tiers and zero-read paid-write cache', () => {
  const models = gmiCloudModelsToModelDescriptions({
    data: [
      {
        id: 'a/flat-collapse',
        pricing: {
          prompt: '0.000000100', completion: '0.000000300', input_cache_read: '0', input_cache_write: '0',
          overrides: [{ min_prompt_tokens: 128000, prompt: '0.000000100', completion: '0.000000300' }],
        },
      },
      {
        id: 'b/zero-read-paid-write',
        pricing: { prompt: '0', completion: '0', input_cache_read: '0', input_cache_write: '0.000001' },
      },
      {
        id: 'c/bad-prices',
        created: 1.5,
        context_length: 4.5,
        pricing: { prompt: '-1', completion: '0.5oops', input_cache_read: '1e307' },
      },
    ],
  });

  assert.deepEqual(models[0].chatPrice, { input: 0.1, output: 0.3 });
  assert.deepEqual(models[0].interfaces, [LLM_IF_OAI_Chat]);

  assert.deepEqual(models[1].chatPrice, { input: 0, output: 0, cache: { read: 0, write: 1 } });
  assert.deepEqual(models[1].interfaces, [LLM_IF_OAI_Chat, LLM_IF_OAI_PromptCaching]);

  assert.equal(models[2].chatPrice, undefined);
  assert.equal(models[2].created, 0);
  assert.equal(models[2].contextWindow, null);
  for (const model of models)
    assert.equal(ModelDescription_schema.safeParse(model).success, true, model.id);
});


test('GMI Cloud schema v2.4 row: enforces tighter max_tokens ceiling, avoids contradictory precision suffix, respects streaming: false', () => {
  const [noStream, ripple] = gmiCloudModelsToModelDescriptions({
    data: [
      schemaV24,
      {
        ...schemaV24,
        id: 'gmicloud/no-stream',
        description: '',
        quantization: 'bf16',
        output_modalities: [{ ...schemaV24.output_modalities[0], streaming: false }],
      },
    ],
  });

  assert.equal(ripple.label, 'ricursiveAI/Ripple-65B-Preview');
  assert.equal(ripple.contextWindow, 1048576);
  assert.equal(ripple.maxCompletionTokens, 16384);
  assert.deepEqual(ripple.chatPrice, { input: 0.2, output: 0.6, cache: { read: 0.05 } });
  assert.deepEqual(new Set(ripple.interfaces), new Set([LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching]));
  // description already mentions serving precision, so BF16 suffix is not appended
  assert.equal(ripple.description, schemaV24.description);

  assert.equal(noStream.interfaces.includes(LLM_IF_HOTFIX_NoStream), true);
  assert.equal(noStream.description, 'Served in BF16.');
});


test('GMI Cloud listing: filters before dedupe, rejects catalog-wide schema break, keeps empty and filtered lists', () => {
  assert.deepEqual(gmiCloudModelsToModelDescriptions({ data: [] }), []);
  assert.deepEqual(gmiCloudModelsToModelDescriptions({ data: [{ ...schemaV24, is_ready: false }] }), []);
  assert.throws(
    () => gmiCloudModelsToModelDescriptions({ data: [{ id: 'a/b', context_length: 'string' }, { id: '   ' }] }),
    /failed to parse any models/,
  );

  const models = gmiCloudModelsToModelDescriptions({
    data: [
      { ...schemaV24, id: 'zai/glm-6', is_ready: false, name: 'unready' },
      { ...schemaV24, id: 'zai/glm-6', output_modalities: [{ type: 'image' }], name: 'image-only' },
      { id: 'zai/glm-6', created: 100, name: 'live-glm-6' },
      { id: 'zai/glm-6', created: 100, name: 'duplicate-live' },
      { id: 'zai/bad-row', context_length: 'very long' },
      { id: 'zai/glm-7', created: 200 },
      { id: 'deepseek/deepseek-v5' },
      { id: 'zai/glm-6-air', created: 100 },
      { id: 'moonshot/kimi-k4', output_modalities: ['text'], input_modalities: ['text', 'image'] },
    ],
  });
  assert.deepEqual(models.map(m => m.id), ['deepseek/deepseek-v5', 'moonshot/kimi-k4', 'zai/glm-7', 'zai/glm-6', 'zai/glm-6-air']);
  assert.equal(models.find(m => m.id === 'zai/glm-6')?.label, 'live-glm-6');
  assert.deepEqual(models[0], { id: 'deepseek/deepseek-v5', label: 'deepseek/deepseek-v5', created: 0, updated: 0, description: '', contextWindow: null, interfaces: [LLM_IF_OAI_Chat] });
  assert.deepEqual(models[1].interfaces, [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision]);
});
