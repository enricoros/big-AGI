/**
 * The editor's look, in Joy CSS variables: the same rules serve the light and dark schemes. Font size and line height
 * are inherited from the editor's root (its content scaling), the text color from the host's container; the host sets
 * the padding through --TextEditor-paddingBlock and --TextEditor-paddingInline. CodeMirror's base theme is light-only
 * by default: every color it sets is restated here.
 */
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';


export const editorLook: Extension = EditorView.theme({

  '&': {
    height: '100%',
    color: 'inherit',
    backgroundColor: 'transparent',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    fontFamily: 'var(--joy-fontFamily-body)',
    lineHeight: 'inherit',
  },
  '.cm-content': {
    padding: 'var(--TextEditor-paddingBlock, 0) var(--TextEditor-paddingInline, 0)',
    caretColor: 'currentColor',
    // the text wraps at the editor's width: a drawn block wider than it (a long code line) scrolls inside itself, and
    // does not widen every line
    minWidth: 0,
  },
  '.cm-line': {
    padding: '0',
    // the characters as typed: no ligatures or contextual forms (the code font's arrows, the body font's 'x' between
    // digits), as the chat draws code
    fontVariantLigatures: 'none',
  },
  '.cm-placeholder': {
    // as Joy's text fields
    color: 'inherit',
    opacity: 0.64,
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'currentColor',
  },
  '.cm-selectionBackground': {
    backgroundColor: 'var(--joy-palette-neutral-softActiveBg)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    backgroundColor: 'var(--joy-palette-primary-softActiveBg)',
  },

  // find panel
  '.cm-panels': {
    backgroundColor: 'var(--joy-palette-background-surface)',
    color: 'var(--joy-palette-text-primary)',
    fontFamily: 'var(--joy-fontFamily-body)',
    fontSize: 'var(--joy-fontSize-sm)',
  },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--joy-palette-divider)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--joy-palette-divider)' },
  '.cm-panel.cm-search': { padding: '0.5rem 1.75rem 0.5rem 0.75rem' },
  '.cm-panel.cm-search label': { fontSize: 'inherit' },
  '.cm-textfield': {
    backgroundColor: 'var(--joy-palette-background-surface)',
    color: 'inherit',
    border: '1px solid var(--joy-palette-neutral-outlinedBorder)',
    borderRadius: 'var(--joy-radius-sm)',
    fontSize: 'inherit',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--joy-palette-background-level1)',
    color: 'inherit',
    border: '1px solid var(--joy-palette-neutral-outlinedBorder)',
    borderRadius: 'var(--joy-radius-sm)',
    fontSize: 'inherit',
  },
  '.cm-button:active': {
    backgroundImage: 'none',
    backgroundColor: 'var(--joy-palette-background-level2)',
  },
  // strong enough to show on the soft background a host may draw (the message edit box is soft warning)
  '.cm-searchMatch': {
    backgroundColor: 'var(--joy-palette-warning-softActiveBg)',
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'var(--joy-palette-warning-solidBg)',
    color: 'var(--joy-palette-warning-solidColor)',
  },

});

