# Editor - The Text Editor

One editor for long text, `src/modules/editor/`, built on CodeMirror 6. It edits message text and attachment text.
The host contract is `editor.types.ts`, and is not repeated here. This doc owns why, what a prop cannot say, the
measured facts and the gaps.

## Why

A plain text area has no preview and draws a long text whole in the page: typing in a 200,000-character text takes
64 ms per key (p95) there, and 16 ms in the editor, which draws the lines in view. One editor for every place that
edits long text gives each the same modes, keys and undo.

## What

The editor edits a string. It persists nothing, knows no entity and makes no AI call; the host owns the text, the
mode and when to save. Three modes, switched without changing the text, selection, scroll or undo:
- Source: the text as it is, in the body font, as a text area shows it. No highlighting, no Markdown behavior
  beyond the formatting keys (B, I and K with Ctrl, or Cmd on a Mac), which read no syntax.
- Live: Markdown drawn in place (headings, emphasis, lists, rules, and top-level tables, code and diagrams through
  the chat's block renderer), except where the selection is, which shows its source. The Markdown language loads
  here, with the keys that need it: Enter continues a list or a quote, Backspace removes their markup, a URL pasted
  over a selection makes a link.
- Reading: the text drawn by the chat's block renderer, not editable; selection and copy work.

Plain text (`language: 'plain'`) has one mode, its source.

Find (F with Ctrl or Cmd) is the editor's own panel: the browser's find sees only the lines the editor has drawn.

**What a prop cannot say.** The text and the edit it was made on, the keys, the mode, the layout and the scale are the
props, stated once in `editor.types.ts`. Beyond them:
- Box: the editor draws no box. The host draws it and insets the text through `--TextEditor-paddingBlock` and
  `--TextEditor-paddingInline`. Text and drawn blocks start at that inset in every mode (the editor sets the blocks
  gutter, `--Blocks-gutter`, to zero), and the text wraps at the editor's width: a drawn block wider than it scrolls
  inside itself, as in the chat.
- Focus goes through the handle, never through a query for a text area: the view is a contenteditable.
- Copy: the view writes the copied text itself, from its text and not from what it draws (only the lines near the
  viewport are in the page), and prevents the default. A host that rewrites copies from the page's selection leaves a
  copy that is already written, as the chat's copy cleanup does.

**Live against Reading.** Live keeps one source line as one drawn line, so its spacing is its own, where Reading has
the stylesheet's margins. The rest of the Live look is the chat's Markdown stylesheet restated by hand, each copy
naming the rule it restates: a change to that stylesheet is repeated there.

**Loading.** CodeMirror is in no route's first load: it arrives with the first edit. Until it does, and if it cannot
(two retries, then logged), a plain text area edits the same value with the same keys, handle and line breaks; the
view that replaces it starts at its selection and focus, and in Source looks the same. Reading needs no CodeMirror.
A text keeps its own line breaks: a CRLF text stays CRLF.

**Spelling marks.** An editor focused by script (opening an edit) shows the marks after the first click from outside,
as a text area does. Marks do not survive a redraw of styled text, and Chrome then re-checks only around the caret:
Source keeps them, Live loses some.

**Hosts.** `BlockEdit_TextFragment`, for the text parts of a message and the text of an attachment: the edit box,
the Enter and Escape rules, the mode switch at the end of the text (sticky at the bottom of the view on a long
text). An edit opens in Source. The language is plain where the chat shows the part as plain text (a user message
while Markdown in User Messages is off, View as text, a code attachment, an attachment of a system message), else
Markdown.

## Measured

Production build (`next build`), gzip. The chat route's first load holds no CodeMirror code. The editor's lazy
import is 3 chunks, 199 kB: the view 55, state 15, commands 7, search 6, `@codemirror/language` with the two
`@lezer` packages the commands import 19, Markdown 15 (`lang-markdown`, `@lezer/markdown`), this module 7, and 72 of
HTML, CSS and JavaScript grammars with autocomplete, which the editor does not use.

Those 72 kB cannot be shaken out through `@codemirror/lang-markdown`: its module creates the HTML language at the
top, in a call webpack does not take for free of side effects (a `PURE` call with an object argument), so any import
from the package keeps them. Building the language without `markdown()` saved 4 kB.

A second import for the Markdown part was measured (108 kB on a first edit, 89 kB more when Live first opens) and
not taken: it is a second place where a chunk can fail to load.

## Gaps

- The 72 kB of unused grammars. Dropping them means using `@lezer/markdown` directly in place of
  `@codemirror/lang-markdown` (one import of about 127 kB) and porting or losing that package's list keys. Revisit
  when the chunk size matters.
- Live leaves math, `[[...]]` references, relative-path images and nested blocks as source. A nested list is
  indented by its source spaces, not by the stylesheet's 2em per level, and a task item keeps its own column.
  Revisit on demand.
- Reading draws the whole text with the chat renderer on each visit: one long task on a large text (about 0.6 s for
  200,000 characters, development build). Revisit with a production measurement.
- In the inline layout a switch to Reading keeps the mode switch under the pointer, not the place in the text; the
  fallback text area keeps no place. Revisit on report.
- A press that the browser handles (the first on an unfocused editor) takes no part in CodeMirror's own mouse
  selection: a drag from it selects natively, and the view follows the selection.
- The message editor's mode switch, while sticky, covers the end of a long line under it. A jump to the end or the
  start of a text of about 230,000 characters makes CodeMirror log "Measure loop restarted more than 5 times" once
  (not at 136,000); the view is right. Revisit on report.
- Checked in Chrome only: Firefox, Safari and a real IME were not driven (composition by synthetic events). The
  inline layout relies on the browser's scroll anchoring to keep the switch under the pointer, and so does a diagram
  drawn late in Reading; Safari's anchoring was not checked.
- Not built: the review of pending changes, and the editor in the other places that edit long text (persona
  instructions, the composer).
