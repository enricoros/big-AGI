/// <reference types="node" />
// Run: `NODE_ENV=development npx tsx --test src/server/trpc/trpc.transformer.server.test.ts`
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { describe, it } from 'node:test';

import { serverTransformer } from './trpc.transformer.server';
import { transformer } from './trpc.transformer';


const wireText = (input: unknown) => JSON.stringify(transformer.serialize(input));
const read = (wire: unknown) => serverTransformer.input.deserialize(wire);

describe('reading client input', () => {

  // one object in several places, as when a chat repeats an image
  const shared = { gone: undefined, list: [undefined, 1, [undefined]], numbers: [NaN, Infinity, -Infinity, -0, 0] };
  const input = {
    a: shared, parts: [shared, { deep: shared }], none: null, empty: {}, noItems: [], text: 'NaN',
    'dotted.key': shared, 'back\\slash': undefined, 'both\\.': [undefined], '': { '': undefined }, 0: undefined,
  };

  it('restores undefined and the numbers JSON lacks, wherever they are', () => {
    for (const value of [input, [input, undefined], undefined, null, NaN, 'text', [], [[[undefined]]]])
      assert.deepStrictEqual(read(JSON.parse(wireText(value))), value);
  });

  it('reads the same when the request was parsed in another realm, as in the local Edge sandbox', () => {
    const wire = runInNewContext('JSON.parse(text)', { text: wireText(input) });
    assert.ok(!(wire instanceof Object));
    assert.deepStrictEqual(read(wire), input);
  });

  it('leaves other types as JSON wrote them, and restores what they hold', () => {
    const wire = JSON.parse(wireText({
      date: new Date(0), url: new URL('https://example.com/'), big: 1n, bytes: new Uint8Array([1, 2]),
      set: new Set([undefined, 1]), map: new Map([['k', { gone: undefined }]]),
    }));
    assert.deepStrictEqual(read(wire), {
      date: '1970-01-01T00:00:00.000Z', url: 'https://example.com/', big: '1', bytes: [1, 2],
      set: [undefined, 1], map: [['k', { gone: undefined }]],
    });
  });

  it('ignores an annotation that names no value of the input, or another kind of value', () => {
    const json = { list: [null], text: 'x', digits: '5', word: 'y', zero: 0 };
    const annotations = {
      'list.1': ['undefined'], 'list.00': ['undefined'], 'list.length': ['number'], 'list.0.x': ['undefined'], missing: ['undefined'], 'missing.x': ['undefined'],
      toString: ['undefined'], '__proto__.x': ['undefined'], text: ['undefined'], digits: ['number'], word: ['number'], zero: ['undefined'], list: ['unknown', { 5: ['undefined'] }], 'text.0': 'odd',
    };
    assert.deepStrictEqual(read({ json, meta: { values: annotations, referentialEqualities: { list: ['text'] }, v: 1 } }), json);
    for (const values of [null, 'text', 7, [], [[]], { list: null }])
      assert.deepStrictEqual(read({ json, meta: { values } }), json);
  });

  it('stays with the properties of the input itself, not with inherited ones', () => {
    Object.defineProperty(Object.prototype, 'inherited', { value: null, writable: true, configurable: true });
    try {
      const values = { inherited: ['undefined'], 'a.inherited': ['undefined'], '__proto__.inherited': ['undefined'], 'a.constructor.prototype.inherited': ['undefined'] };
      const input = read({ json: { a: {} }, meta: { values } });
      assert.deepEqual([Object.keys(input), Object.keys(input.a)], [['a'], []]);
      assert.equal((Object.prototype as any).inherited, null);
    } finally {
      delete (Object.prototype as any).inherited;
    }
  });

  it('leaves out a __proto__ key, and does not change the request it was given', () => {
    const text = '{"json":{"a":{"__proto__":{"x":1},"b":null}},"meta":{"values":{"a.b":["undefined"]}}}';
    const wire = JSON.parse(text);
    const input = read(wire);
    assert.equal(input.a.x, undefined);
    assert.deepStrictEqual(input, { a: { b: undefined } });
    assert.equal(JSON.stringify(wire), text);
  });

});
