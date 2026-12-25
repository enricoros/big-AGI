/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/modules/llms/server/ollama/ollama.router.test.ts`
// What the admin screen shows of a host's answer: Ollama's own words, or a short reason when the host is something else.
import assert from 'node:assert/strict';
import { after, before, describe, it, mock } from 'node:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { TRPCError } from '@trpc/server';

import type { ChatGenerateContentContext } from '~/server/trpc/trpc.server';

import { llmOllamaRouter } from './ollama.router';


const PAGE = 'Please log in';

let server: Server;
let origin: string;

before(async () => {
  mock.method(console, 'log', () => undefined); // the fetcher logs each failure
  server = createServer((req, res) => {
    const url = req.url ?? '';
    const answer = (status: number, body: string, headers = {}) => res.writeHead(status, headers).end(body);
    if (url.startsWith('/login')) answer(404, `<html>${PAGE}</html>`);
    else if (url.startsWith('/proxy')) answer(307, '', { location: '/login' });
    else if (url.startsWith('/website')) answer(200, `<html>${PAGE}</html>`);
    else if (url.startsWith('/missing')) answer(404, JSON.stringify({ error: 'model \'x\' not found' }));
    else if (url.startsWith('/failed')) answer(200, '{"status":"pulling manifest"}\n{"error":"file does not exist"}\n');
    else answer(200, url.endsWith('/pull') ? '{"status":"pulling manifest"}\r\n{"status":"pulling abc","total":9,"completed":9}\r\n{"status":"success"}\r\n' : '');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  mock.restoreAll();
  server.close();
});

// the procedures of the hosted branch ask for a user
const caller = llmOllamaRouter.createCaller({ sessionUserId: 'someone' } as unknown as ChatGenerateContentContext);
const call = (operation: 'adminPull' | 'adminDelete', path: string) =>
  caller[operation]({ access: { dialect: 'ollama', ollamaHost: origin + path }, name: 'x' });


describe('Ollama admin calls', () => {

  it('answer with the status and error of Ollama', async () => {
    assert.deepEqual(await call('adminPull', ''), { status: 'x: success', error: undefined });
    assert.deepEqual(await call('adminPull', '/failed'), { status: 'x: pulling manifest', error: 'file does not exist' });
    assert.equal(await call('adminDelete', ''), undefined);
    await assert.rejects(call('adminDelete', '/missing'), { message: 'Ollama delete issue: HTTP 404: no such model, or this is not an Ollama address.' });
  });

  it('give a reason, not the page, when a login page or a website answers', async () => {
    for (const operation of ['adminPull', 'adminDelete'] as const)
      for (const path of ['/website', '/login', '/proxy'])
        await assert.rejects(call(operation, path), (error: unknown) => {
          assert.ok(error instanceof TRPCError);
          assert.ok(!JSON.stringify([error.message, error.cause]).includes(PAGE), `${operation} ${path}: ${error.message}`);
          return true;
        });
  });

});
