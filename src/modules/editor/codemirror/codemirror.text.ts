/**
 * The editor's string contract at the state level, with no view: the host's text goes in and comes back byte for byte.
 *
 * The document holds lines joined by '\n'. Beside them the state keeps the text as the host has it: the string the host
 * gave last (at creation or as a later value), or the one the user's last edit made, with the line break the text came
 * with (the rule of ../editor.lineBreaks.ts). So a CRLF text stays CRLF, text typed, pasted or inserted with other
 * breaks takes the document's, and an edit knows the text it was made on. A text with mixed or bare-CR breaks comes
 * back with one kind of break, and only once it is edited.
 */
import { Annotation, EditorState, type Extension, StateField, Transaction, type TransactionSpec } from '@codemirror/state';

import { lineBreakOf } from '../editor.lineBreaks';


/** Brings the host's value in: the host has that text already, so it is not emitted. */
const _hostValue = Annotation.define<string>();

const _hostTextField = StateField.define<{ text: string, lineBreak: '\r\n' | '\n' }>({
  create: state => ({ text: state.doc.toString(), lineBreak: '\n' }),
  update: (host, tr) => {
    const value = tr.annotation(_hostValue);
    if (value !== undefined) return { text: value, lineBreak: lineBreakOf(value) };
    return !tr.docChanged ? host : { text: tr.newDoc.sliceString(0, tr.newDoc.length, host.lineBreak), lineBreak: host.lineBreak };
  },
});

/** The smallest splice from one text to the other, so selection, scroll and undo history map across it. */
function _minimalChange(before: string, after: string) {
  const shortest = Math.min(before.length, after.length);
  let from = 0;
  while (from < shortest && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  let tail = 0;
  while (tail < shortest - from && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++;
  return { from, to: before.length - tail, insert: after.slice(from, after.length - tail) };
}


export function createTextState(text: string, extensions: Extension): EditorState {
  return EditorState.create({ doc: text, extensions: [_hostTextField.init(() => ({ text, lineBreak: lineBreakOf(text) })), extensions] });
}

/** The text as the host has it: the string it gave last, or the one the user's last edit made. */
export function stateText(state: EditorState): string {
  return state.field(_hostTextField).text;
}

/**
 * The user's edit in a transaction, as onChange reports it: the text it made, and the text it was made on (the string
 * the host gave last, or the one the previous edit made). Null when the transaction is not one: no change, or the
 * host's own value.
 */
export function userEdit(tr: Transaction): { text: string, previous: string } | null {
  if (!tr.docChanged || tr.annotation(_hostValue) !== undefined) return null;
  return { text: stateText(tr.state), previous: stateText(tr.startState) };
}

/** The host's new value, adopting its line break: out of the undo history, which maps through it. */
export function externalTextSpec(state: EditorState, text: string): TransactionSpec {
  return {
    changes: _minimalChange(state.doc.toString(), state.toText(text).toString()),
    annotations: [_hostValue.of(text), Transaction.addToHistory.of(false)],
  };
}
