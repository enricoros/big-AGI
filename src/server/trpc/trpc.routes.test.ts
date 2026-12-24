/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/server/trpc/trpc.routes.test.ts`
// The two API routes as deployed: one call per HTTP request, also when a single call is sent as a batch, as our streaming client does.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';


const routes = {
  edge: () => import('../../../app/api/edge/[trpc]/route'),
  cloud: () => import('../../../app/api/cloud/[trpc]/route'),
};

for (const [name, load] of Object.entries(routes))
  describe(`/api/${name}`, () => {

    const get = async (path: string) => {
      const { GET } = await load();
      const response = await GET(new Request(`https://app.test/api/${name}/${path}`));
      return { status: response.status, text: await response.text() };
    };

    it('takes one call per request', async t => {
      for (const level of ['error', 'warn', 'log'] as const) t.mock.method(console, level, () => undefined);
      const several = await get('a,b?batch=1&input=%7B%7D');
      assert.equal(several.status, 400);
      assert.match(several.text, /maximum size/);
    });

    it('takes a batch of one', async t => {
      for (const level of ['error', 'warn', 'log'] as const) t.mock.method(console, level, () => undefined);
      const one = await get('a?batch=1&input=%7B%7D');
      assert.equal(one.status, 404); // no such procedure: it was looked for
      assert.doesNotMatch(one.text, /maximum size/);
    });

  });
