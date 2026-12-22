/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/modules/llms/server/llm.server.files.test.ts`
// The file routes hand back what the host answers. Each one, called with the hosts it has to serve and with some it must not.
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { env } from '~/server/env.server';

import { llmAnthropicRouter } from './anthropic/anthropic.router';
import { llmGeminiRouter } from './gemini/gemini.router';
import { llmOpenAIRouter } from './openai/openai.router';


const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ctx = { reqSignal: new AbortController().signal } as any;
const anthropic = llmAnthropicRouter.createCaller(ctx), gemini = llmGeminiRouter.createCaller(ctx), openai = llmOpenAIRouter.createCaller(ctx);

const antAccess = (anthropicHost: string) => ({ dialect: 'anthropic' as const, anthropicKey: 'key', anthropicHost });
const gemAccess = (geminiHost: string) => ({ dialect: 'gemini' as const, geminiKey: 'key', geminiHost, minSafetyLevel: 'HARM_BLOCK_THRESHOLD_UNSPECIFIED' as const });
const oaiAccess = (oaiHost: string, dialect: 'openai' | 'localai' = 'openai') => ({ dialect, oaiKey: 'key', oaiOrg: '', oaiHost });

const ROUTES: Record<string, { own: string[], call: (host: string) => Promise<unknown> }> = {
  // the vendor's host as people type it: none, bare, with a scheme, with the version
  'anthropic download': { own: ['', 'api.anthropic.com', 'https://api.anthropic.com/v1'], call: host => anthropic.fileApiDownload({ access: antAccess(host), fileId: 'f1' }) },
  'anthropic metadata': { own: ['', 'https://api.anthropic.com/'], call: host => anthropic.fileApiGetMetadata({ access: antAccess(host), fileId: 'f1' }) },
  'anthropic delete': { own: [''], call: host => anthropic.fileApiDelete({ access: antAccess(host), fileId: 'f1' }) },
  'gemini download': { own: ['', 'https://generativelanguage.googleapis.com/v1beta'], call: host => gemini.fileApiDownload({ access: gemAccess(host), fileName: 'files/f1' }) },
  'gemini metadata': { own: [''], call: host => gemini.fileApiGetMetadata({ access: gemAccess(host), fileName: 'files/f1' }) },
  'gemini upload': { own: [''], call: host => gemini.fileApiUploadStart({ access: gemAccess(host), sizeBytes: 1, mimeType: 'text/plain', displayName: 'f' }) },
  'gemini delete': { own: [''], call: host => gemini.fileApiDelete({ access: gemAccess(host), fileName: 'files/f1' }) },
  'openai download': { own: ['', 'api.openai.com', 'https://api.openai.com/v1'], call: host => openai.containerFileDownload({ access: oaiAccess(host), containerId: 'c1', fileId: 'f1' }) },
  'openai delete': { own: [''], call: host => openai.containerFileDelete({ access: oaiAccess(host), containerId: 'c1', fileId: 'f1' }) },
};

/** Calls the route on a network where every request succeeds; returns the hosts it reached, or the refusal */
async function hostsReached(call: () => Promise<unknown>): Promise<string[] | string> {
  const reached: string[] = [];
  globalThis.fetch = async input => {
    reached.push(new URL(String(input)).host);
    return Response.json({ id: 'f1', filename: 'f', mime_type: 'text/plain', size_bytes: 1, created_at: '2026-01-01T00:00:00Z', type: 'file', name: 'files/f1' }, { headers: { 'x-goog-upload-url': 'https://upload.example/?upload_id=1' } });
  };
  try {
    await call();
  } catch (error: any) {
    if (!reached.length) return String(error.message);
  }
  return reached;
}


describe('the file routes', () => {

  it('reach the vendor, and no other host the caller names', async () => {
    for (const [name, { own, call }] of Object.entries(ROUTES)) {
      for (const host of own) {
        const reached = await hostsReached(() => call(host));
        assert.ok(Array.isArray(reached) && reached.length === 1 && /^(api\.(anthropic|openai)|generativelanguage\.googleapis)\.com$/.test(reached[0]), `${name} '${host}': ${reached}`);
      }
      for (const host of ['https://files.example', 'https://api.openai.com.example', 'https://api.anthropic.com@files.example', 'https://files.example/?api.openai.com'])
        assert.match(String(await hostsReached(() => call(host))), /files are available at .* own address only/, `${name} '${host}'`);
    }
    // the same host field on another vendor's dialect
    assert.match(String(await hostsReached(() => openai.containerFileDownload({ access: oaiAccess('', 'localai'), containerId: 'c1', fileId: 'f1' }))), /own address only/);
  });

  it('reach a gateway when the deployment is set to it, also when the caller names that one', async () => {
    const saved = { ...env };
    Object.assign(env, { OPENAI_API_HOST: 'https://gateway.example/openai', ANTHROPIC_API_HOST: 'https://gateway.example/anthropic' });
    try {
      for (const [route, host] of [['openai download', ''], ['openai download', 'https://gateway.example/openai/'], ['anthropic download', ''], ['anthropic download', 'https://gateway.example/anthropic']])
        assert.deepEqual(await hostsReached(() => ROUTES[route].call(host)), ['gateway.example'], `${route} '${host}'`);
      assert.match(String(await hostsReached(() => ROUTES['openai download'].call('https://gateway.example/elsewhere'))), /own address only/);
    } finally {
      Object.assign(env, { OPENAI_API_HOST: saved.OPENAI_API_HOST, ANTHROPIC_API_HOST: saved.ANTHROPIC_API_HOST });
    }
  });

});
