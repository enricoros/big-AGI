import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CONDENSE_MIN_CHARS, isCondensableText, truncateToFullWords } from './condense.helpers';


describe('condenseTextFromText helpers', () => {

  it('does not offer condensing for short drafts, ignoring surrounding whitespace', () => {
    assert.equal(isCondensableText('hello'), false);
    assert.equal(isCondensableText(' '.repeat(200)), false);
    assert.equal(isCondensableText('x'.repeat(CONDENSE_MIN_CHARS - 1)), false);
  });

  it('offers condensing at the minimum length', () => {
    assert.equal(isCondensableText('x'.repeat(CONDENSE_MIN_CHARS)), true);
  });

  it('truncates to full words', () => {
    assert.equal(truncateToFullWords('one two three', 100), 'one two three');
    assert.equal(truncateToFullWords('one two three', 9), 'one two');
  });

  it('hard-cuts a single long word', () => {
    assert.equal(truncateToFullWords('abcdefghij', 4), 'abcd');
  });
});
