import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listModelsRunDispatch } from '../../listModels.dispatch';


test('MiniMax regional endpoints enrich bare model IDs with the same catalog', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    object: 'list',
    data: [{ id: 'MiniMax-M4', object: 'model', owned_by: 'MiniMax' }],
  }));

  const list = async (oaiHost: string) => {
    const { models } = await listModelsRunDispatch({ dialect: 'openai', oaiHost, oaiKey: 'test', oaiOrg: '' });
    return models.find(model => model.id === 'MiniMax-M4');
  };

  const mainland = await list('https://api.minimax.cn/v1');
  assert.ok(mainland);
  assert.deepEqual(mainland, await list('https://api.minimax.io'));
  assert.equal(mainland.contextWindow, 1000000);
  assert.equal(mainland.maxCompletionTokens, 262144);
  assert.deepEqual(mainland.parameterSpecs?.find(spec => spec.paramId === 'llmVndOaiEffort')?.enumValues, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.notDeepEqual(mainland, await list('https://gateway.example/proxy/api.minimax.io'));
});
