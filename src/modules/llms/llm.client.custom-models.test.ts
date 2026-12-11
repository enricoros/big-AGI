import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import type { DLLM } from '~/common/stores/llms/llms.types';
import type { DModelsService } from '~/common/stores/llms/llms.service.types';
import * as store from '~/common/stores/llms/store-llms';

import * as client from './llm.client';


// The models of a custom OpenAI-compatible service, through the real listing (CSF path: dispatch -> mocked fetch) and
// the real store: a host without a models list keeps the listed models, the user edits and the custom models; custom
// models persist in their stated shape (the store persists `llms` as JSON, no partialize).

const SID = 'openai-gw';
const service: DModelsService = { id: SID, label: 'Gateway', vId: 'openai', setup: { oaiHost: 'https://gateway.example', oaiKey: 'test', csf: true } as any };

const _listedLLM = (id: string, edits?: Partial<DLLM>): DLLM => ({
  id: `${SID}-${id}`, label: id, created: 0, updated: 0, description: '', hidden: false,
  contextTokens: 8192, maxOutputTokens: 4096, interfaces: ['oai-chat'], parameterSpecs: [], initialParameters: { llmRef: id },
  sId: SID, vId: 'openai', ...edits,
});

const _serviceLLMs = () => store.llmsStoreState().llms.filter(llm => llm.sId === SID);

const _mockList = (t: { mock: { method: Function } }, status: number, ids: string[] = []) =>
  t.mock.method(globalThis, 'fetch', async () => Response.json(status === 200 ? { object: 'list', data: ids.map(id => ({ id, object: 'model', created: 0, owned_by: 'me' })) } : { error: { message: 'Not Found' } }, { status }));

const _update = () => client.llmsUpdateModelsForServiceOrThrow(SID, { at: Date.now(), via: 'service' });


beforeEach(() => {
  store.useModelsStore.setState({
    sources: [structuredClone(service)],
    llms: [_listedLLM('alpha', { userLabel: 'My Alpha', userStarred: true, userParameters: { llmTemperature: 0.2 } }), _listedLLM('beta')],
    changelog: [],
  });
});


describe('a host without a models list', () => {

  for (const status of [404, 405])
    test(`HTTP ${status}: the listed models, user edits and custom models stay as they were; the service says why`, async (t) => {
      const customId = store.llmsStoreActions().userCreateLLM(SID, 'Mine', 'my-model');
      assert.ok(customId);
      const before = store.llmsStoreState().llms;
      _mockList(t, status);

      assert.deepEqual(await _update(), { models: [] });

      assert.equal(store.llmsStoreState().llms, before); // not even re-set: no listing was applied
      assert.deepEqual(store.llmsStoreState().sources[0].accessStatus, { modelsListUnavailable: `http-${status}` });
      assert.deepEqual(store.llmsStoreState().changelog, []); // nothing changed, nothing logged
    });

  test('a later listing replaces the models as usual and clears the status; the custom model is kept', async (t) => {
    const customId = store.llmsStoreActions().userCreateLLM(SID, 'Mine', 'my-model');
    _mockList(t, 404);
    await _update();

    t.mock.restoreAll();
    _mockList(t, 200, ['alpha', 'gamma']);
    await _update();

    const ids = _serviceLLMs().map(llm => llm.id);
    assert.ok(ids.includes(customId!) && ids.includes(`${SID}-alpha`) && ids.includes(`${SID}-gamma`) && !ids.includes(`${SID}-beta`), ids.join());
    assert.equal(_serviceLLMs().find(llm => llm.id === `${SID}-alpha`)?.userLabel, 'My Alpha');
    assert.equal(store.llmsStoreState().sources[0].accessStatus, undefined);
  });

  test('other failures still throw and change nothing', async (t) => {
    const before = store.llmsStoreState().llms;
    _mockList(t, 401);
    await assert.rejects(_update());
    assert.equal(store.llmsStoreState().llms, before);
  });

});


describe('custom models', () => {

  test('created in the stated shape: user-made, custom, no source, opaque id, beside the service models', () => {
    const id = store.llmsStoreActions().userCreateLLM(SID, 'Mine', 'org/my-model');
    assert.ok(id);
    assert.match(id, new RegExp(`^${SID}::custom-[\\w-]{10}$`));
    assert.ok(!id.includes('my-model'), 'the id is not derived from the Model ID');

    const llms = store.llmsStoreState().llms;
    assert.equal(llms[0].id, id); // contiguous with its service, as the UI groups by service
    const { id: _, ...rest } = llms[0];
    assert.deepEqual(rest, {
      label: 'Mine', created: 0, updated: 0, description: '', hidden: false,
      contextTokens: null, maxOutputTokens: null, interfaces: ['oai-chat', 'oai-chat-fn'], parameterSpecs: [],
      initialParameters: { llmRef: 'org/my-model', llmResponseTokens: null },
      sId: SID, vId: 'openai',
      isUserClone: true, isUserCustom: true,
    });
  });

  test('one per Model ID and service; none for a missing service or an empty Model ID', () => {
    assert.ok(store.llmsStoreActions().userCreateLLM(SID, 'A', 'm'));
    assert.equal(store.llmsStoreActions().userCreateLLM(SID, 'B', 'm'), null);
    assert.equal(store.llmsStoreActions().userCreateLLM('missing', 'C', 'n'), null);
    assert.equal(store.llmsStoreActions().userCreateLLM(SID, 'D', ''), null);
  });

  test('a service with no models yet gets its first model', () => {
    store.useModelsStore.setState({ llms: [] });
    const id = store.llmsStoreActions().userCreateLLM(SID, 'First', 'first');
    assert.deepEqual(store.llmsStoreState().llms.map(llm => llm.id), [id]);
  });

  test('an edited Model ID keeps the id, and the model is found by its new Model ID only', () => {
    const id = store.llmsStoreActions().userCreateLLM(SID, 'Mine', 'old-ref')!;
    const llm = store.llmsStoreState().llms.find(l => l.id === id)!;
    store.llmsStoreActions().updateLLM(id, { initialParameters: { ...llm.initialParameters, llmRef: 'new-ref' } });

    const llms = store.llmsStoreState().llms;
    assert.equal(client.findDLLMUserCustomByRef(llms, SID, 'new-ref')?.id, id);
    assert.equal(client.findDLLMUserCustomByRef(llms, SID, 'old-ref'), undefined);
    assert.ok(store.llmsStoreActions().userCreateLLM(SID, 'Again', 'old-ref')); // the old Model ID is free again
  });

  test('kept across a listing that does not have it, and removed with the service\'s user models', () => {
    const id = store.llmsStoreActions().userCreateLLM(SID, 'Mine', 'my-model')!;
    store.llmsStoreActions().setServiceLLMs(SID, [_listedLLM('alpha')], true, false, null);
    assert.ok(_serviceLLMs().some(llm => llm.id === id && llm.isUserCustom));

    store.llmsStoreActions().removeCustomModels(SID);
    assert.ok(!_serviceLLMs().some(llm => llm.id === id));
  });

  test('persisted and loaded back as created', () => {
    const id = store.llmsStoreActions().userCreateLLM(SID, 'Mine', 'my-model')!;
    const created = store.llmsStoreState().llms.find(l => l.id === id)!;
    const loaded: DLLM = JSON.parse(JSON.stringify(created));
    assert.deepEqual(loaded, created);

    // loaded on a build that predates the marker: still a user model, kept by a listing
    const legacyRead: DLLM = { ...loaded };
    delete legacyRead.isUserCustom;
    store.useModelsStore.setState({ llms: [legacyRead] });
    store.llmsStoreActions().setServiceLLMs(SID, [_listedLLM('alpha')], true, false, null);
    assert.ok(_serviceLLMs().some(llm => llm.id === id));
  });
});
