import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { listModelsRunDispatch } from './listModels.dispatch';


// A custom OpenAI-compatible host that serves chat but no models list: 404/405 is a distinct outcome ('list unavailable'),
// not an empty list, so the client can keep the service's models. Offline: fetch is mocked.

const _mockStatus = (t: { mock: { method: Function } }, status: number, body: unknown = { error: { message: `status ${status}` } }) => {
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
    urls.push(String(url));
    return Response.json(body, { status });
  });
  return urls;
};

const _list = (oaiHost: string) => listModelsRunDispatch({ dialect: 'openai', oaiHost, oaiKey: 'test', oaiOrg: '' });


describe('models list of a custom OpenAI-compatible host', () => {

  for (const status of [404, 405] as const)
    test(`HTTP ${status}: no models, and the 'list unavailable' outcome`, async (t) => {
      const urls = _mockStatus(t, status);
      const result = await _list('https://gateway.example');
      assert.deepEqual(result, { models: [], accessStatus: { modelsListUnavailable: `http-${status}` } });
      assert.deepEqual(urls, ['https://gateway.example/v1/models']);
    });

  for (const status of [401, 403, 500])
    test(`HTTP ${status}: the listing fails, as before`, async (t) => {
      _mockStatus(t, status);
      await assert.rejects(_list('https://gateway.example'));
    });

  test('a host that lists: its models, and no access status', async (t) => {
    _mockStatus(t, 200, { object: 'list', data: [{ id: 'my-model', object: 'model', created: 0, owned_by: 'me' }] });
    const result = await _list('https://gateway.example');
    assert.deepEqual(result.models.map(m => m.id), ['my-model']);
    assert.equal(result.accessStatus, undefined);
  });

  test('api.openai.com: a 404 is a failure, not a missing list', async (t) => {
    _mockStatus(t, 404);
    await assert.rejects(_list('https://api.openai.com'));
  });

});
