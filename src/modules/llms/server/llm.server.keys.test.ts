/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/modules/llms/server/llm.server.keys.test.ts`
// The keys of a deployment go to the hosts of the deployment. A caller who names another host brings their own key, or
// gets no request: otherwise anyone could have a key sent to a server of theirs.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { env } from '~/server/env.server';

import { synthesizeOpenAIProtocol } from '~/modules/speex/protocols/rpc/synthesize-openai';

import { anthropicAccess } from './anthropic/anthropic.access';
import { bedrockAccessAsync, BedrockAccessSchema, bedrockResolveRegion, bedrockURLRuntime } from './bedrock/bedrock.access';
import { geminiAccess } from './gemini/gemini.access';
import { OPENAI_API_PATHS, openAIAccess, OpenAIDialects } from './openai/openai.access';


type VendorRequest = { headers: HeadersInit, url: string };
type VendorAccess = (host: string, key: string) => VendorRequest;

const openAI = (dialect: OpenAIDialects): VendorAccess => (oaiHost, oaiKey) =>
  openAIAccess({ dialect, oaiKey, oaiOrg: '', oaiHost }, 'model', OPENAI_API_PATHS.chatCompletions);

type ServerKey = Extract<keyof typeof env, `${string}_API_KEY`>;
type NoCallerHost = 'ELEVENLABS_API_KEY' | 'GOOGLE_CLOUD_API_KEY'; // not used by the server, and search on Google's own host

/** Every other `*_API_KEY` of env.server.ts, with the request that carries it: a new one does not compile until it is here. */
const SERVER_KEYS: Record<Exclude<ServerKey, NoCallerHost>, VendorAccess> = {
  ALIBABA_API_KEY: openAI('alibaba'),
  ANTHROPIC_API_KEY: (host, anthropicKey) => anthropicAccess({ dialect: 'anthropic', anthropicKey, anthropicHost: host || null }, '/v1/messages'),
  AZURE_OPENAI_API_KEY: openAI('azure'),
  CEREBRAS_API_KEY: openAI('cerebras'),
  DEEPSEEK_API_KEY: openAI('deepseek'),
  GEMINI_API_KEY: (geminiHost, geminiKey) => geminiAccess({ dialect: 'gemini', geminiKey, geminiHost, minSafetyLevel: 'HARM_BLOCK_THRESHOLD_UNSPECIFIED' }, null, '/v1beta/models', false),
  GROQ_API_KEY: openAI('groq'),
  LOCALAI_API_KEY: openAI('localai'),
  METAAI_API_KEY: openAI('metaai'),
  MISTRAL_API_KEY: openAI('mistral'),
  MODULAR_API_KEY: openAI('modular'),
  MOONSHOT_API_KEY: openAI('moonshot'),
  NEUROROUTERS_API_KEY: openAI('neurorouters'),
  NVIDIANIM_API_KEY: openAI('nvidianim'),
  OPENAI_API_KEY: openAI('openai'),
  OPENROUTER_API_KEY: openAI('openrouter'),
  PERPLEXITY_API_KEY: openAI('perplexity'),
  SAKANA_API_KEY: openAI('sakanaai'),
  TOGETHERAI_API_KEY: openAI('togetherai'),
  XAI_API_KEY: openAI('xai'),
};

// the deployment: all its keys are set, and Azure's host, which has no default
Object.assign(env, Object.fromEntries(Object.keys(SERVER_KEYS).map(name => [name, `server-key-${name}`])), {
  OPENAI_API_ORG_ID: 'server-key-org',
  BEDROCK_BEARER_TOKEN: 'server-key-bedrock',
  AZURE_OPENAI_API_ENDPOINT: 'https://unit.openai.azure.com',
});

const sends = ({ headers, url }: VendorRequest, text: string) => (JSON.stringify([...new Headers(headers)]) + url).includes(text);


describe('a server key goes to the server\'s own host only', () => {

  for (const [name, access] of Object.entries(SERVER_KEYS))
    it(name, () => {
      const own = access('', '');
      assert.ok(sends(own, `server-key-${name}`), 'without a host, the server key is used');

      const { host, origin } = new URL(own.url);
      for (const callerHost of ['https://foreign.example', `https://${host}.foreign.example`, `https://${host}@foreign.example`, `${origin}/other/path`]) {
        // with a key of their own: a request, and nothing of the server's in it
        const paid = access(callerHost, 'caller-key');
        assert.ok(sends(paid, 'caller-key') && !sends(paid, 'server-key'), callerHost);

        // without: no request, or one without the server's keys, or the server's own (the vendors that ignore the caller's host)
        let unpaid: VendorRequest | null = null;
        try {
          unpaid = access(callerHost, '');
        } catch { /* refused */ }
        assert.ok(!unpaid || !sends(unpaid, 'server-key') || unpaid.url === own.url, `${callerHost} -> ${unpaid?.url}`);
      }
    });

  it('BEDROCK_BEARER_TOKEN: the region is in the host name, and is the server\'s', async () => {
    const request = (bedrockRegion: string) => {
      const access: BedrockAccessSchema = { dialect: 'bedrock', bedrockBearerToken: '', bedrockAccessKeyId: '', bedrockSecretAccessKey: '', bedrockSessionToken: null, bedrockRegion };
      return bedrockAccessAsync(access, 'POST', bedrockURLRuntime(bedrockResolveRegion(access), 'model', 'invoke', false), {});
    };
    const own = await request('');
    assert.ok(sends(own, 'server-key-bedrock'));
    assert.equal((await request('foreign.example/#')).url, own.url);
  });

  it('OPENAI_API_KEY, for voice', async t => {
    const requests: VendorRequest[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      requests.push({ url, headers: init.headers! });
      return new Response('audio', { headers: { 'content-type': 'audio/mpeg' } });
    });
    for (const apiHost of [undefined, 'https://foreign.example'])
      for await (const _ of synthesizeOpenAIProtocol({ access: { dialect: 'openai', apiHost }, text: 'hello', voice: { dialect: 'openai' }, streaming: false })) { /* to its end */ }
    assert.deepEqual(requests.map(request => [new URL(request.url).host === 'foreign.example', sends(request, 'server-key')]), [[false, true], [true, false]]);
  });

});
