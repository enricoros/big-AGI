/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/server/outbound.test.ts`
// Which addresses a server connects to for its callers, row by row of the table in outbound.ts, and that neither a redirect
// nor a public name pointing to loopback is a way around it.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { fetchResponseOrTRPCThrow, TRPCFetcherError } from './trpc/trpc.router.fetchers';
import { fetchWithAbortableConnectionRetry } from './trpc/trpc.fetchers.retrier';
import { OUTBOUND_REFUSED_CODE, outboundFetch, outboundRefusal, OutboundRefusedError } from './outbound';


const PLATFORM_VARIABLES = ['NODE_ENV', 'VERCEL', 'NEXT_PUBLIC_DEPLOYMENT_TYPE'];
const env = process.env as Record<string, string | undefined>;
const savedEnv = Object.fromEntries(PLATFORM_VARIABLES.map(name => [name, env[name]]));
const realFetch = globalThis.fetch;

/** The process as a given kind of server: a production build, with only the platform variables given */
function serverIs(variables: Record<string, string>) {
  for (const name of PLATFORM_VARIABLES) delete env[name];
  Object.assign(env, { NODE_ENV: 'production', ...variables });
}

beforeEach(() => serverIs({ VERCEL: '1' }));
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [name, value] of Object.entries(savedEnv))
    if (value === undefined) delete env[name];
    else env[name] = value;
});

/** Replaces the network: `answers` by URL, anything else is a 200. Returns the requests made. */
function network(answers: Record<string, Response> = {}) {
  const requests: { url: string, init: RequestInit }[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init: init ?? {} });
    return answers[String(input)] ?? new Response('answer');
  };
  return requests;
}

const redirect = (status: number, location: string) => new Response('moved', { status, headers: { location } });


// the columns of the table

const LOCAL = [
  // loopback and this host, by name and in every notation the URL parser accepts
  'http://localhost:11434/api/tags', 'http://LOCALHOST./', 'http://app.localhost/', 'http://localhost.localdomain/', 'http://%6c%6fcalhost/', 'http://\uFF4Cocalhost/', 'http://local\thost/',
  'http://127.0.0.1:8080/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://127\u30020\u30020\u30021/', 'http://0.0.0.0:11434/',
  'http://[::1]:11434/', 'http://[::]/', 'http://[::ffff:127.0.0.1]:11434/', 'http://user:password@localhost/',
  // private networks and names
  'http://10.0.0.1/', 'http://172.16.0.1/', 'http://172.31.255.255/', 'http://192.168.1.1/', 'http://100.64.0.1/', 'http://[fd12:3456::1]/', 'http://[64:ff9b::7f00:1]/',
  'http://ollama:11434/', 'http://host.docker.internal:11434/', 'http://nas.local/', 'http://db.home.arpa/',
  // the scheme does not matter: a browser endpoint is a WebSocket
  'ws://localhost:9222/devtools', 'wss://10.0.0.1/',
];
const METADATA = [
  'http://169.254.169.254/latest/meta-data/', 'http://169.254.170.2/v2/credentials/', 'http://metadata.google.internal/',
  'http://[::ffff:169.254.169.254]/', 'http://[fd00:ec2::254]/', 'http://[fe80::1]/', 'http://100.100.100.200/',
];
const PUBLIC = [
  'https://api.openai.com/v1/models', 'https://my-llm.trycloudflare.com/', 'http://llm.example.com:11434/v1', 'https://llm.example.com:9002/v1', 'http://34.120.5.6:8000/', 'http://[2606:4700::1111]/',
  // the edges of the ranges, and names that only resemble a refused one
  'http://9.255.255.255/', 'http://11.0.0.1/', 'http://172.15.0.1/', 'http://172.32.0.1/', 'http://192.169.0.1/', 'http://100.63.0.1/', 'http://100.128.0.1/', 'http://169.253.0.1/', 'http://223.255.255.255/',
  'https://localhost.example.com/', 'https://metadata.example.com/', 'https://internal.example.com/', 'https://10.0.0.1.example.com/',
];
const RUNTIME_PORT = ['http://localtest.me:9001/', 'http://127.0.0.1.nip.io:9001/', 'https://llm.example.com:9001/v1']; // public names: the first two point to loopback

// its rows, but for the browser's
const SERVERS: [name: string, variables: Record<string, string>, publicOnly: boolean][] = [
  ['next dev', { NODE_ENV: 'development', VERCEL: '1' }, false],
  ['Docker', { NEXT_PUBLIC_DEPLOYMENT_TYPE: 'docker' }, false],
  ['Vercel', { VERCEL: '1' }, true],
  ['Vercel, known from the build only', { NEXT_PUBLIC_DEPLOYMENT_TYPE: 'vercel-preview' }, true],
];

describe('the addresses a server connects to', () => {

  for (const [name, variables, publicOnly] of SERVERS)
    it(`${name}: ${publicOnly ? 'public only, and not the port of the runtime API' : 'public and local'}, no metadata service`, () => {
      serverIs(variables);
      for (const url of PUBLIC) assert.equal(outboundRefusal(url), null, url);
      for (const url of METADATA) assert.match(outboundRefusal(url) ?? 'connects', /metadata|public addresses only/, url);
      for (const url of LOCAL) assert.match(outboundRefusal(url) ?? 'connects', publicOnly ? /public addresses only/ : /^connects$/, url);
      for (const url of RUNTIME_PORT) assert.match(outboundRefusal(url) ?? 'connects', publicOnly ? /port 9001/ : /^connects$/, url);
    });

  it('the browser: any, by the platform\'s own fetch', async () => {
    const init = { method: 'POST', body: '{}' };
    const requests = network();
    Object.assign(globalThis, { window: {} });
    try {
      for (const url of [LOCAL[0], METADATA[0], RUNTIME_PORT[0]]) await outboundFetch(url, init);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
    assert.deepEqual(requests, [LOCAL[0], METADATA[0], RUNTIME_PORT[0]].map(url => ({ url, init })));
  });

});


describe('outboundFetch', () => {

  it('a refused address gets no request, nor does one reached by redirect', async () => {
    for (const [from, to] of [
      ['http://localhost:9001/', null],
      ['https://hop.example/', 'http://localhost:9001/next'],
      ['https://hop.example/', '//127.0.0.1:9001/next'], // relative to the scheme
      ['https://hop.example/', 'http://localtest.me:9001/next'],
      ['https://hop.example/', 'https://hop2.example/'], // two hops
    ] as const) {
      const requests = network({ ...(to && { [from]: redirect(302, to) }), 'https://hop2.example/': redirect(307, 'http://169.254.169.254/') });
      await assert.rejects(outboundFetch(from, {}), OutboundRefusedError, `${from} -> ${to}`);
      assert.deepEqual(requests.filter(({ url }) => !url.includes('hop')), [], `${from} -> ${to}`);
    }
  });

  it('follows a redirect as the platform does: method, body and credentials', async () => {
    const POST = { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer key', 'x-api-key': 'key' } };
    const seen = async (status: number, location: string) => {
      const requests = network({ 'https://a.example/v1': redirect(status, location) });
      assert.equal(await (await outboundFetch('https://a.example/v1', POST)).text(), 'answer');
      const { url, init } = requests[1];
      return [url, init.method, init.body, [...new Headers(init.headers).keys()].join()];
    };
    // same origin: 307 repeats the request, 301-303 turn a POST into a GET without its content headers
    assert.deepEqual(await seen(307, '/v1/'), ['https://a.example/v1/', 'POST', '{}', 'authorization,content-type,x-api-key']);
    assert.deepEqual(await seen(302, '/v1/'), ['https://a.example/v1/', 'GET', undefined, 'authorization,x-api-key']);
    // another origin: without the credentials the platform drops
    assert.deepEqual(await seen(308, 'https://b.example/v1'), ['https://b.example/v1', 'POST', '{}', 'content-type,x-api-key']);
  });

  it('does not wait for the body of the redirect: in the edge runtime its cancel may never settle', { timeout: 2000 }, async () => {
    const answer = redirect(302, '/v2');
    answer.body!.cancel = () => new Promise(() => undefined);
    network({ 'https://a.example/v1': answer });
    assert.equal(await (await outboundFetch('https://a.example/v1', {})).text(), 'answer');
  });

  it('gives up on what it cannot check or finish: a hidden target, another scheme, a loop', async () => {
    const hidden = Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' });
    for (const answer of [hidden, redirect(302, 'data:text/plain,x'), redirect(302, 'https://a.example/')]) {
      const requests = network({ 'https://a.example/': answer });
      await assert.rejects(outboundFetch('https://a.example/', {}), TypeError);
      assert.ok(requests.length <= 21);
    }
    // a 3xx that is not a redirect is an answer, whatever its Location
    network({ 'https://a.example/': new Response(null, { status: 304, headers: { location: 'https://b.example/' } }) });
    assert.equal((await outboundFetch('https://a.example/', {})).status, 304);
  });

});


describe('a refused address through the tRPC fetcher', () => {

  it('is a connection failure with its own code, says what to do, and is not retried', async t => {
    t.mock.method(console, 'log', () => undefined); // the fetcher logs each failure
    const requests = network();
    let attempts = 0;
    const error = await fetchWithAbortableConnectionRetry(() => {
      attempts++;
      return fetchResponseOrTRPCThrow({ url: 'http://localhost:11434/api/tags?key=secret', name: 'Ollama' });
    }, new AbortController().signal).then(() => assert.fail('not refused'), error => error);

    assert.ok(error instanceof TRPCFetcherError);
    assert.deepEqual([error.category, error.connErrorName, error.causeText], ['connection', OUTBOUND_REFUSED_CODE, 'this server connects to public addresses only - host: localhost:11434']);
    assert.match(error.message, /Refused -> http:\/\/localhost:11434\/api\/tags \n.*Direct Connection/);
    assert.doesNotMatch(error.message, /secret/);
    assert.deepEqual([attempts, requests.length], [1, 0]);
  });

});
