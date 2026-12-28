import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listModelsRunDispatch } from '../../listModels.dispatch';


test('NexRoute hosts keep the chat models with their listed price, and drop embeddings, images and audio', async (t) => {
  const row = (id: string, type: string, unit: string, input?: number, output?: number) => ({
    id, object: 'model', created: 1797922718, owned_by: 'nexroute', type, category: type, task: 'Text Generation', description: `${id} on NexRoute`, is_new: false,
    pricing: { currency: 'USD', unit, input_per_1m_usd: input, output_per_1m_usd: output },
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    object: 'list',
    data: [
      row('gpt-oss-120b', 'chat', 'per_1m_tokens', 0.012, 0.06),
      row('bge-base-en-v1.5', 'embedding', 'per_1m_tokens', 0.002, 0),
      row('flux-2-klein-4b', 'image', 'per_image'),
      row('whisper', 'audio', 'per_minute'),
    ],
  }));

  const list = async (oaiHost: string) => (await listModelsRunDispatch({ dialect: 'openai', oaiHost, oaiKey: 'test', oaiOrg: '' })).models;

  const models = await list('https://nexroute.run');
  assert.deepEqual(models.map(model => model.id), ['gpt-oss-120b']);
  assert.deepEqual(models[0].chatPrice, { input: 0.012, output: 0.06 });
  assert.equal(models[0].description, 'gpt-oss-120b on NexRoute');
  assert.deepEqual(models[0].interfaces, ['oai-chat']);

  // not on a host that merely carries the name
  assert.notDeepEqual((await list('https://nexroute.run.example.com/v1')).map(model => model.id), ['gpt-oss-120b']);
});
