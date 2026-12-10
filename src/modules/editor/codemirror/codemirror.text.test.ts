// The editor's string contract, with no view: line breaks kept, the host's value against undo, the text an edit was made on.
// Run: `NODE_ENV=development npx tsx --test src/modules/editor/codemirror/codemirror.text.test.ts`

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { history, undo } from '@codemirror/commands';
import type { EditorState, Transaction } from '@codemirror/state';

import { createTextState, externalTextSpec, stateText, userEdit } from './codemirror.text';


function runCommand(state: EditorState, command: typeof undo): EditorState {
  let next = state;
  assert.equal(command({ state, dispatch: (tr: Transaction) => next = tr.state }), true);
  return next;
}


test('a CRLF text comes back byte for byte, and new lines take its break', () => {
  const text = '# Title\r\n\r\n- one\r\n- two\r\n';
  let state = createTextState(text, []);
  assert.equal(stateText(state), text);

  state = state.update({ changes: { from: state.doc.length, insert: 'three\nfour\r\nfive' }, userEvent: 'input.paste' }).state;
  assert.equal(stateText(state), text + 'three\r\nfour\r\nfive');
});

test('a value from the host keeps the undo history and the caret, and is not itself undone', () => {
  let state = createTextState('alpha beta', [history()]);
  state = state.update({ changes: { from: 0, insert: 'X' }, selection: { anchor: 1 }, userEvent: 'input.type' }).state;
  state = state.update(externalTextSpec(state, 'Xalpha beta gamma')).state;
  assert.equal(state.selection.main.head, 1);

  state = runCommand(state, undo);
  assert.equal(stateText(state), 'alpha beta gamma');
  assert.equal(undo({ state, dispatch: () => {} }), false);
});

test('an edit after a value from the host was made on that value, exactly as given, not on the text before it', () => {
  let state = createTextState('draft', []);
  let tr = state.update({ changes: { from: 5, insert: ' one' }, userEvent: 'input.type' });
  assert.deepEqual(userEdit(tr), { text: 'draft one', previous: 'draft' });
  state = tr.state;

  // a change from elsewhere, with mixed breaks: the host is not told of its own value
  const hostValue = 'draft one\r\nfrom elsewhere\nend';
  tr = state.update(externalTextSpec(state, hostValue));
  assert.equal(userEdit(tr), null);
  state = tr.state;

  tr = state.update({ changes: { from: state.doc.length, insert: '!' }, userEvent: 'input.type' });
  assert.deepEqual(userEdit(tr), { text: 'draft one\r\nfrom elsewhere\r\nend!', previous: hostValue });
});
