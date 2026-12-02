/**
 * Markdown for the editor, in two parts.
 *
 * - The formatting keys (bold, italic, link) edit the source in place and read no syntax: they serve every mode that
 *   edits a Markdown text.
 * - The language (GFM) is what Live preview reads, and brings the keys that need it: Enter continues a list or a
 *   quote, Backspace removes their markup, a URL pasted over a selection makes it a link. Source is the text as it
 *   is, and has none of them.
 */
import { EditorSelection, type EditorState, type Extension, Prec, type TransactionSpec } from '@codemirror/state';
import { type Command, keymap } from '@codemirror/view';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';


/** Wraps each selection in the marker, or unwraps it when the selection or its surroundings already carry it. */
function _toggleWrap(state: EditorState, marker: string): TransactionSpec {
  return {
    ...state.changeByRange(range => {
      const selected = state.sliceDoc(range.from, range.to);
      const inside = selected.length >= 2 * marker.length && selected.startsWith(marker) && selected.endsWith(marker);
      const around = !inside
        && state.sliceDoc(Math.max(0, range.from - marker.length), range.from) === marker
        && state.sliceDoc(range.to, range.to + marker.length) === marker;
      if (inside || around) {
        const from = around ? range.from - marker.length : range.from;
        const inner = inside ? selected.slice(marker.length, -marker.length) : selected;
        return { changes: { from, to: around ? range.to + marker.length : range.to, insert: inner }, range: EditorSelection.range(from, from + inner.length) };
      }
      const inner = selected || 'text';
      const anchor = range.from + marker.length;
      return { changes: { from: range.from, to: range.to, insert: marker + inner + marker }, range: EditorSelection.range(anchor, anchor + inner.length) };
    }),
    userEvent: 'input',
    scrollIntoView: true,
  };
}

function _formatting(spec: (state: EditorState) => TransactionSpec): Command {
  return view => {
    view.dispatch(spec(view.state));
    return true;
  };
}


export const markdownFormattingKeys: Extension = Prec.high(keymap.of([
  { key: 'Mod-b', run: _formatting(state => _toggleWrap(state, '**')) },
  { key: 'Mod-i', run: _formatting(state => _toggleWrap(state, '*')) },
  {
    // keeps the selection as the label and selects the destination, so pasting a URL completes the link
    key: 'Mod-k', run: _formatting(state => {
      const { from, to } = state.selection.main;
      const label = state.sliceDoc(from, to) || 'link text';
      const destination = from + label.length + 3;
      return {
        changes: { from, to, insert: `[${label}](https://)` },
        selection: { anchor: destination, head: destination + 'https://'.length },
        userEvent: 'input',
        scrollIntoView: true,
      };
    }),
  },
]));

export const markdownLanguageSupport: Extension = markdown({ base: markdownLanguage, completeHTMLTags: false });
