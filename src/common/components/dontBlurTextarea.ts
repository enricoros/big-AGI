import * as React from 'react';


/**
 * The text field a node is in (itself included), or null. A text field is a textarea, an editable element (the text
 * editor), or an element marked data-agi-text-field: one that holds the focus of an edit without being editable (the
 * text editor's Reading view).
 */
export function closestTextField(node: Node | null): Element | null {
  const element = node instanceof Element ? node : node?.parentElement;
  return element?.closest('textarea, [contenteditable="true"], [data-agi-text-field]') ?? null;
}

/**
 * onMouseDown guard for buttons that act on a focused text field (mic, new chat, etc.):
 * preventing the default keeps focus - and the caret, and focus-scoped shortcuts - where
 * the user is typing. Module-level pure function: one stable reference, no hook needed.
 */
export function dontBlurTextareaOnMouseDown(event: React.MouseEvent): void {
  if (closestTextField(document.activeElement))
    event.preventDefault();
}
