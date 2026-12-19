import assert from 'node:assert/strict';
import { test } from 'node:test';

import { imageGenerateImagineArt } from './imageGenerate-imagineart';
import { imagineArtImageResolveModel, imagineArtResolveAspectRatio } from '../vendors/imagineart/imagineart.models';


// a 1x1 transparent PNG
const _PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

const _input = {
  api: 'imagineart' as const,
  access: { dialect: 'imagineart' as const, clientSideFetch: false, imagineArtKey: 'test-key', imagineArtHost: '' },
  generationConfig: { model: 'imagineart-2.0', prompt: 'a red kite over the sea', aspectRatio: '16:9' as const },
  t2iContextName: 'settings-engine-test' as const,
};


test('ImagineArt models: Auto is the latest own model, unknown picks and ratios resolve away', () => {
  assert.equal(imagineArtImageResolveModel(undefined), 'imagineart-2.0');
  assert.equal(imagineArtImageResolveModel('imagineart-1.5'), 'imagineart-1.5');
  assert.equal(imagineArtImageResolveModel('gone-model'), 'imagineart-2.0');
  assert.equal(imagineArtResolveAspectRatio('imagineart-2.0', '21:9'), '21:9');
  assert.equal(imagineArtResolveAspectRatio('imagineart-1.5', '21:9'), undefined); // 1.5 does not take 21:9
  assert.equal(imagineArtResolveAspectRatio('imagineart-1.5', '1:3'), '1:3');
  assert.equal(imagineArtResolveAspectRatio('imagineart-2.0', undefined), undefined);
});

test('ImagineArt generation: submits, polls to completion, downloads the signed result', async (t) => {
  const requests: { url: string, method: string, body?: any, authorization?: string }[] = [];
  let polls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    requests.push({
      url: String(url),
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      authorization: headers.get('authorization') ?? undefined,
    });
    if (String(url).endsWith('/v1/image/generate'))
      return Response.json({ status: 'success', data: { id: 'gen-1', status: 'pending' } }, { status: 202 });
    if (String(url).endsWith('/v1/generations/gen-1/status'))
      return Response.json(++polls < 2
        ? { status: 'success', data: { id: 'gen-1', status: 'processing' } }
        : { status: 'success', data: { id: 'gen-1', status: 'completed', images: [{ url: 'https://cdn.example.com/gen-1.png' }] } });
    if (String(url) === 'https://cdn.example.com/gen-1.png')
      return new Response(Buffer.from(_PNG_BASE64, 'base64'), { headers: { 'content-type': 'image/png' } });
    throw new Error(`unexpected fetch: ${url}`);
  });

  const ops = [];
  for await (const op of imageGenerateImagineArt(_input, undefined))
    ops.push(op);

  assert.equal(ops[0].p, 'state');
  const created = ops.filter(op => op.p === 'createImage');
  assert.equal(created.length, 1);
  const image = (created[0] as Extract<typeof ops[number], { p: 'createImage' }>).image;
  assert.equal(image.mimeType, 'image/png');
  assert.equal(image.base64Data, _PNG_BASE64);
  assert.equal(image.width, 1);
  assert.equal(image.height, 1);
  assert.equal(image.altText, 'a red kite over the sea');

  // the submit carries the key and only the catalog inputs of the model
  assert.equal(requests[0].url, 'https://api.imagine.art/v1/image/generate');
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].authorization, 'Bearer test-key');
  assert.deepEqual(requests[0].body, { model: 'imagineart-2.0', input: { prompt: 'a red kite over the sea', aspect_ratio: '16:9' } });
  assert.equal(polls, 2);
});

test('ImagineArt generation: a failed generation surfaces its message', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (String(url).endsWith('/v1/image/generate'))
      return Response.json({ status: 'success', data: { id: 'gen-2', status: 'pending' } }, { status: 202 });
    return Response.json({ status: 'success', data: { id: 'gen-2', status: 'failed', message: 'prompt rejected' } });
  });

  await assert.rejects(async () => {
    for await (const _op of imageGenerateImagineArt(_input, undefined)) { /* drain */ }
  }, /prompt rejected/);
});
