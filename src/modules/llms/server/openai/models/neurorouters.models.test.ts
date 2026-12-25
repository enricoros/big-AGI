import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { listModelsRunDispatch } from '../../listModels.dispatch';


test('NeuroRouters lists chat models from /api/v1/models, filters non-chat entries, and sorts by provider family', async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(String(url));
    return Response.json({
      object: 'list',
      data: [
        { id: 'openai/gpt-4o-mini', object: 'model', created: 1721260800, owned_by: 'openai' },
        {
          id: 'anthropic/claude-sonnet-4.6',
          object: 'model',
          created: 1740000000,
          owned_by: 'anthropic',
          name: 'Claude Sonnet 4.6',
          context_length: 200000,
          max_output_tokens: 16384,
          supported_parameters: ['reasoning', 'response_format'],
        },
        { id: 'black-forest-labs/flux-video-upscale', object: 'model', created: 1740000000, owned_by: 'black-forest-labs' },
        { id: 'openai/text-embedding-3-large', object: 'model', type: 'embedding', owned_by: 'openai' },
      ],
    });
  });

  const { models } = await listModelsRunDispatch({ dialect: 'neurorouters', oaiKey: 'nr_test_key_12345', oaiOrg: '', oaiHost: '' });

  assert.deepEqual(requests, ['https://neurorouters.com/api/v1/models']);
  assert.deepEqual(models.map(m => m.id), ['anthropic/claude-sonnet-4.6', 'openai/gpt-4o-mini']);

  const claude = models[0];
  assert.equal(claude.label, 'Claude Sonnet 4.6');
  assert.equal(claude.contextWindow, 200000);
  assert.equal(claude.maxCompletionTokens, 16384);
  assert.ok(claude.interfaces.includes(LLM_IF_OAI_Chat));
  assert.ok(claude.interfaces.includes(LLM_IF_OAI_Fn));
  assert.ok(claude.interfaces.includes(LLM_IF_OAI_Vision));
  assert.ok(claude.interfaces.includes(LLM_IF_OAI_Reasoning));
  assert.ok(claude.interfaces.includes(LLM_IF_OAI_Json));

  const gpt = models[1];
  assert.equal(gpt.label, 'OpenAI · GPT 4o Mini');
  assert.equal(gpt.contextWindow, null);
  assert.ok(gpt.interfaces.includes(LLM_IF_OAI_Vision));
});
