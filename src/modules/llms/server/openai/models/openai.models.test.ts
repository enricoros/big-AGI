/// <reference types="node" />

// What the model list holds when OpenAI lists a tier id this build has no definition for: a generation ships tier by tier
// (6.3 Astra alone, 6.1 Sol a month before 6.1 Terra), and the vendor's list is live before our next release.
// Only the vendor's listing is replaced; the ids below are not OpenAI's.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { listModelsRunDispatch } from '../../listModels.dispatch';
import { llmOrtOaiLookup } from './openai.models';


const GPT6_TIERS = ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-sol', 'gpt-6-luna']; // defined in this build
const INFERRED = ['gpt-7-sol', 'gpt-6.9-astra-healthcare', 'gpt-6.9-luna']; // a new generation, a configuration of a new tier, a new tier
const NOT_GUESSED = 'gpt-6.9-nova'; // a tier name we have never seen

test('OpenAI lists a tier this build does not define: the entry works, and offers nothing a tier of its generation rejects', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    object: 'list',
    data: [...GPT6_TIERS, ...INFERRED, NOT_GUESSED].map(id => ({ id, object: 'model', created: 1796000000, owned_by: 'system' })),
  }));
  const models = (await listModelsRunDispatch({ dialect: 'openai', oaiHost: '', oaiKey: 'test', oaiOrg: '' })).models.filter(m => !m.idVariant);
  const model = (id: string) => models.find(m => m.id === id)!;
  const spec = (id: string, paramId: string) => model(id).parameterSpecs?.find(s => s.paramId === paramId);

  for (const id of INFERRED) {
    const arrival = model(id);

    // it works: shown as not curated, with a context size and an effort to pick; no price, which would be a guess
    assert.ok(arrival.label.startsWith('[?] GPT-'), `${id} is labeled ${arrival.label}`);
    assert.ok(arrival.contextWindow && spec(id, 'llmVndOaiEffort')?.enumValues?.length, `${id} has no size or no effort`);
    assert.equal(arrival.chatPrice, undefined);

    // it is safe: an option one tier lacks is a 400 on a chat with the new one, so every option offered is one all tiers take
    for (const offered of arrival.parameterSpecs ?? [])
      for (const tier of GPT6_TIERS) {
        const theirs = spec(tier, offered.paramId);
        assert.ok(theirs, `${id} offers ${offered.paramId}, which ${tier} does not have`);
        assert.ok(offered.enumValues || !theirs.enumValues, `${id} offers every value of ${offered.paramId}, ${tier} only some`);
        for (const value of offered.enumValues ?? [])
          assert.ok(!theirs.enumValues || theirs.enumValues.includes(value), `${id} offers ${offered.paramId} '${value}', which ${tier} rejects`);
      }
  }

  // the rule above has something to remove: a newer Luna is not GPT-6 Luna, which has Pro mode
  assert.ok(spec('gpt-6-luna', 'llmVndOaiReasoningMode') && !spec('gpt-6.9-luna', 'llmVndOaiReasoningMode'));

  // a configuration of a new tier names its tier; a tier name we do not know stays as the vendor sent it, with no contract
  assert.equal(model('gpt-6.9-astra-healthcare').label, '[?] GPT-6.9 Astra [healthcare]');
  assert.equal(model(NOT_GUESSED).contextWindow, null);

  // where the user finds it: newest generation on top, above the newest tier we define; what we could not read, at the end
  assert.deepEqual(models.map(m => m.id).filter(id => [...INFERRED, 'gpt-6.3-astra', NOT_GUESSED].includes(id)), [...INFERRED, 'gpt-6.3-astra', NOT_GUESSED]);

  // OpenRouter lists the same id: the same contract there, cut to what it relays
  const viaOpenRouter = llmOrtOaiLookup('gpt-6.9-luna')?.parameterSpecs?.map(s => s.paramId) ?? [];
  assert.ok(viaOpenRouter.includes('llmVndOaiEffort') && viaOpenRouter.every(paramId => spec('gpt-6.9-luna', paramId)), `OpenRouter gets ${viaOpenRouter}`);
});
