/**
 * The line break rule both editors keep: a text is given back in the line break it came with, which its first line
 * break decides. The editors hold the lines joined by '\n' (a text area's value is normalized to that by the DOM), and
 * text typed, pasted or inserted with other breaks takes the text's.
 *
 * No imports: the plain text area of TextEditor.tsx, which is outside the CodeMirror chunk, and the CodeMirror view both
 * use it.
 */

/** The line break a text keeps: '\r\n' if its first line break is one, else '\n'. */
export function lineBreakOf(text: string): '\r\n' | '\n' {
  const lf = text.indexOf('\n');
  return lf > 0 && text[lf - 1] === '\r' ? '\r\n' : '\n';
}

/** The text with every line break (CRLF, CR or LF) as the given one: '\n' for the lines an editor holds. */
export function withLineBreaks(text: string, lineBreak: '\r\n' | '\n'): string {
  return text.replace(lineBreak === '\n' ? /\r\n?/g : /\r\n?|\n/g, lineBreak);
}
