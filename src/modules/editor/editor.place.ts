/**
 * The place in the text, kept across a switch to and from Reading when the editor fills its container and scrolls
 * itself: the surface that hides leaves the place it showed at its top, the one that shows opens there. A place is a
 * line index plus the fraction of that line scrolled past (12.25: a quarter of line 12 above the top); lines are split
 * at CRLF, CR or LF, as in the editor.
 *
 * Reading maps a place to its own offsets through anchors: the line each part of its drawing starts at, paired with the
 * offset that part is drawn at, and straight lines in between. The parts are those RenderedText draws: one element per
 * block the chat's renderer cuts the text into (each fenced code block, the text between them), and in a Markdown
 * block its top-level headings. A part that does not pair with the text is left out, down to the whole text in
 * proportion, so a drawing that changes shape degrades the mapping and never breaks it.
 */
import { parseBlocksFromText } from '~/modules/blocks/blocks.textparser';


/** Where Reading drew one block of the text: its top, and the tops of the headings at the top level of a Markdown block. */
interface DrawnBlock {
  top: number;
  headings: number[];
}

const _nonSpace = /\S/g;
const _atxHeading = /#{1,6}(?=[ \t\r\n]|$)/y; // at a line start: a top-level heading, as such a line cannot continue a list, a quote or a paragraph


/** The index of the last value at or before x, in non-decreasing values; -1 when x is before them all. */
function _lastAtOrBefore(values: readonly number[], x: number): number {
  let low = -1, high = values.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (values[middle] <= x) low = middle;
    else high = middle - 1;
  }
  return low;
}


/**
 * The blocks drawn in a Reading surface, as offsets from the top of its scrolled content. RenderedText draws a container
 * holding one element per block, and a Markdown block holds its top-level elements in `.markdown-body`.
 */
export function drawnBlocks(surface: HTMLElement): DrawnBlock[] {
  const origin = surface.getBoundingClientRect().top - surface.scrollTop;
  const topOf = (element: Element) => element.getBoundingClientRect().top - origin;
  return Array.from(surface.firstElementChild?.children ?? [], block => {
    const body = block.firstElementChild;
    return {
      top: topOf(block),
      headings: !body?.classList.contains('markdown-body') ? [] : Array.from(body.children).filter(child => /^H[1-6]$/.test(child.tagName)).map(topOf),
    };
  });
}

/**
 * Anchors from text lines to Reading offsets, both non-decreasing, from the start of the text (line 0, offset 0) to its
 * end (the line count, the drawn height). The blocks pair with the drawn elements when there are as many; a block's
 * headings pair when it drew as many (a '#' line inside a fence the renderer does not cut, or an underlined heading,
 * makes the counts differ, and that block's headings are left out).
 */
export function readingAnchors(text: string, markdown: boolean, drawn: readonly DrawnBlock[], height: number): { lines: number[], tops: number[] } {

  // the offset each line starts at
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10 || (code === 13 && text.charCodeAt(i + 1) !== 10)) starts.push(i + 1);
  }

  const lines = [0], tops = [0];
  const add = (line: number, top: number) => {
    // an anchor out of order would map back and forth: left out
    if (line < lines[lines.length - 1] || top < tops[tops.length - 1]) return;
    lines.push(line);
    tops.push(top);
  };

  const blocks = parseBlocksFromText(text);
  if (blocks.length === drawn.length)
    blocks.forEach(({ bkt, sourceStart, sourceEnd }, index) => {
      // a block that is the whole text (an HTML page, a list of images) has no span
      if (sourceStart === undefined || sourceEnd === undefined) return;

      // drawn from its first character that is not white space
      _nonSpace.lastIndex = sourceStart;
      const first = _nonSpace.exec(text);
      if (!first || first.index >= sourceEnd) return;
      add(_lastAtOrBefore(starts, first.index), drawn[index].top);

      if (bkt !== 'md-bk' || !markdown) return;
      const headings: number[] = [];
      for (let line = _lastAtOrBefore(starts, sourceStart); line < starts.length && starts[line] < sourceEnd; line++) {
        _atxHeading.lastIndex = starts[line];
        if (starts[line] >= sourceStart && _atxHeading.test(text)) headings.push(line);
      }
      const drawnHeadings = drawn[index].headings;
      if (headings.length === drawnHeadings.length)
        headings.forEach((line, i) => add(line, drawnHeadings[i]));
    });

  add(starts.length, height);
  return { lines, tops };
}

/** Along anchors (xs non-decreasing): the y at x, on the straight line from the last anchor at or before x to the next; flat past the ends. */
export function interpolate(xs: readonly number[], ys: readonly number[], x: number): number {
  const at = _lastAtOrBefore(xs, x);
  if (at < 0) return ys[0];
  if (at === xs.length - 1) return ys[at];
  return ys[at] + (ys[at + 1] - ys[at]) * (x - xs[at]) / (xs[at + 1] - xs[at]);
}
