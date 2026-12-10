// The place in the text across Reading: anchors from text lines to drawn offsets, also when the drawing does not match.
// Run: `NODE_ENV=development npx tsx --test src/modules/editor/editor.place.test.ts`

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { interpolate, readingAnchors } from './editor.place';


const FENCE = '```';

// lines: 0 '# Title', 2 'Intro.', 4 fence, 5 '# not a heading', 7 fence, 9 '## Next', 11 'Text.'; 12 lines
const TEXT = `# Title\n\nIntro.\n\n${FENCE}bash\n# not a heading\necho\n${FENCE}\n\n## Next\n\nText.`;

// as Reading draws TEXT: the Markdown, the code block, the Markdown after it
const DRAWN = [{ top: 0, headings: [5] }, { top: 100, headings: [] }, { top: 200, headings: [210] }];


test('anchors pair each block and its top-level headings, not the # lines of a fenced block, in LF and CRLF alike', () => {
  const expected = { lines: [0, 0, 0, 4, 9, 9, 12], tops: [0, 0, 5, 100, 200, 210, 400] };
  assert.deepEqual(readingAnchors(TEXT, true, DRAWN, 400), expected);
  assert.deepEqual(readingAnchors(TEXT.replace(/\n/g, '\r\n'), true, DRAWN, 400), expected);
});

test('a drawing that does not match the text pairs only what matches, down to the two ends', () => {
  // an underlined heading is drawn as one, but is not a '#' line: that block's headings are left out, its start kept
  const underlined = TEXT.replace('Intro.', 'Intro\n===');
  const drawn = [{ top: 0, headings: [5, 40] }, ...DRAWN.slice(1)];
  assert.deepEqual(readingAnchors(underlined, true, drawn, 400), { lines: [0, 0, 5, 10, 10, 13], tops: [0, 0, 100, 200, 210, 400] });

  // another number of blocks (the renderer cut the text otherwise): the whole text in proportion
  assert.deepEqual(readingAnchors(TEXT, true, DRAWN.slice(1), 400), { lines: [0, 12], tops: [0, 400] });

  // plain text draws no headings
  assert.deepEqual(readingAnchors(TEXT, false, DRAWN, 400).lines, [0, 0, 4, 9, 12]);

  // an element drawn above the one paired before it is left out: the mapping never runs backward
  assert.deepEqual(readingAnchors(TEXT, true, [{ top: 0, headings: [120] }, ...DRAWN.slice(1)], 400), { lines: [0, 0, 0, 9, 9, 12], tops: [0, 0, 120, 200, 210, 400] });
});

test('places and offsets map both ways; a block that starts with a heading opens at the heading', () => {
  const { lines, tops } = readingAnchors(TEXT, true, DRAWN, 400);
  assert.equal(interpolate(lines, tops, 9), 210);
  assert.equal(interpolate(tops, lines, 150), 6.5);
  assert.equal(interpolate(lines, tops, 6.5), 150);
  assert.equal(interpolate(lines, tops, 20), 400);
  assert.equal(interpolate(tops, lines, -10), 0);
});
