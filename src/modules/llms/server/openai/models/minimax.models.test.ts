import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listModelsRunDispatch } from '../../listModels.dispatch';


test('MiniMax hosts, international, mainland or behind a proxy, enrich bare model IDs with the catalog', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    object: 'list',
    data: [{ id: 'MiniMax-M4', object: 'model', owned_by: 'MiniMax' }],
  }));

  const list = async (oaiHost: string) => {
    const { models } = await listModelsRunDispatch({ dialect: 'openai', oaiHost, oaiKey: 'test', oaiOrg: '' });
    return models.find(model => model.id === 'MiniMax-M4');
  };

  const international = await list('https://api.minimax.io');
  assert.notDeepEqual(international, await list('https://api.example.com/v1'));
  for (const host of ['https://api.minimax.cn/v1', 'https://api.minimaxi.com/v1', 'https://gateway.example/proxy/api.minimax.io'])
    assert.deepEqual(await list(host), international, host);
});
