/**
 * Host contract of the text editor. The editor edits a string: it persists nothing, knows no entity, makes no
 * AI call. The host owns the text, the mode and when to save.
 */
import type { ContentScaling } from '~/common/app.theme';


/** source: the text as it is; live: Markdown rendered except where the selection is; reading: rendered as in chat, not editable */
export type TextEditorMode = 'source' | 'live' | 'reading';

export interface TextEditorHandle {
  focus: (caret?: 'end') => void;                // the text, in the mode that shows; 'end' first moves the caret to the end of the text; does not scroll the page
}

export interface TextEditorProps {
  /**
   * The text. The editor remembers the last string it emitted (or applied) and skips a value that is that same
   * string, so echoing onChange back costs a comparison. Any other value is an external change: applied as one
   * transaction that keeps the undo history and is not itself undoable. Do not change value synchronously inside
   * onChange.
   */
  value: string;
  /**
   * Each edit of the user's (typing, paste, undo): the new text, and the text the edit was made on, which is the string
   * the editor last emitted or last received as value (that same string, so === is a pointer check when the host still
   * holds it). A value the editor has not received yet (not rendered) is not what the edit was made on: a host that
   * saves only over the text an edit saw compares with previous, not with its value.
   */
  onChange?: (value: string, previous: string) => void;
  language: 'markdown' | 'plain';                // plain text has one mode, its source: mode is not read
  /**
   * Controlled; the host owns it, and draws the switch (TextEditorModeSwitch) where it wants it. Switching keeps the
   * text, selection, scroll and undo.
   */
  mode: TextEditorMode;
  /**
   * inline grows with the text (message edit). fill takes a container of definite height (a page) and scrolls itself,
   * and keeps the place in the text across a switch to and from Reading.
   */
  layout: 'inline' | 'fill';
  autoFocus?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  /** Everything the editor draws, at the chat's scale: the text's size and line height, Reading, the blocks of Live. The host sets no typography. */
  contentScaling: ContentScaling;
  /**
   * Enter, with any modifier, goes to the host first: true = handled (no newline, the key goes no further), false =
   * the editor's own Enter (a newline; in Live, the next list item). Ctrl, not the platform's command key, as in the
   * app's shortcuts. The host owns the rule, e.g. which of Enter and Shift+Enter submits. In every mode and in the text
   * area shown while the view loads, never during an IME composition; in Reading, while the surface itself holds the
   * focus, not a control drawn in it.
   */
  onEnter?: (keys: { shift: boolean; ctrl: boolean }) => boolean;
  /** Escape goes to the host first, as Enter does (true = handled), except while the find panel is open: Escape closes it. */
  onEscape?: () => boolean;
  enterKeyHint?: 'enter' | 'done';               // the label of a virtual keyboard's Enter key
}
