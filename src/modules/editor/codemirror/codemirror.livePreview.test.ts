// Live preview: which blocks are drawn rendered and which stay as source, at the edges of the rule.
// Run: `NODE_ENV=development npx tsx --test src/modules/editor/codemirror/codemirror.livePreview.test.ts`

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

import { livePreview } from './codemirror.livePreview';
import { markdownLanguageSupport } from './codemirror.markdown';
import { renderedBlocks } from './codemirror.renderedBlocks';


const FENCE = '```';

function livePreviewState(doc: string, cursor: number): EditorState {
  return EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdownLanguageSupport, livePreview, renderedBlocks.of({ mount: () => {}, unmount: () => {} })],
  });
}

/** The source of each block drawn rendered; the inline decorations come from a view plugin and need a view. */
function renderedSources(state: EditorState): string[] {
  const sources: string[] = [];
  for (const decorations of state.facet(EditorView.decorations))
    if (typeof decorations !== 'function')
      decorations.between(0, state.doc.length, (from, to, decoration) => {
        if (decoration.spec.block) sources.push(state.sliceDoc(from, to));
      });
  return sources;
}


test('top-level fences and tables are drawn rendered; a fence inside a list item stays as source', () => {
  const nested = `- item\n  ${FENCE}js\n  nested()\n  ${FENCE}\n`;
  const fence = `${FENCE}ts\ntop()\n${FENCE}`;
  const table = '| a | b |\n|---|---|\n| 1 | 2 |';
  const state = livePreviewState(`${nested}\n${fence}\n\n${table}\n\nEnd.`, 0);
  assert.deepEqual(renderedSources(state), [fence, table]);
});

test('the block the selection touches shows its source, to the end of its closing fence', () => {
  const fence = `${FENCE}\ncode\n${FENCE}`;
  const doc = `Intro\n\n${fence}\n\nAfter`;
  const fenceFrom = doc.indexOf(FENCE), fenceTo = fenceFrom + fence.length;
  assert.deepEqual(renderedSources(livePreviewState(doc, fenceFrom)), []);
  assert.deepEqual(renderedSources(livePreviewState(doc, fenceTo)), []);
  assert.deepEqual(renderedSources(livePreviewState(doc, fenceTo + 1)), [fence]);

  // moving the selection out redraws it
  const inside = livePreviewState(doc, fenceFrom + 4);
  assert.deepEqual(renderedSources(inside.update({ selection: { anchor: 0 } }).state), [fence]);
});

test('a fence without its closing line is still being written: never drawn', () => {
  const doc = `Text\n\n${FENCE}ts\nconst a = 1;\n`;
  assert.deepEqual(renderedSources(livePreviewState(doc, 0)), []);
});
