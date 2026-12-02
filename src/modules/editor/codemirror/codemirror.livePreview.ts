/**
 * Live preview of Markdown: the text stays the document, and what is not being edited reads as rendered.
 *
 * - Inline: the marks of emphasis, code, links, headings, quotes, list items and tasks hide unless the selection
 *   touches them; then the source shows in place.
 * - Blocks: top-level fenced code and tables are drawn by the chat's block renderer (./codemirror.renderedBlocks.ts)
 *   until the selection enters them. A block nested in a list or a quote does not own whole lines and stays as source.
 *
 * Reveal follows the selection, not the focus: a click outside the editor changes nothing under the pointer.
 */
import { type EditorState, type Range, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';

import { renderedBlocks, type RenderedBlocks } from './codemirror.renderedBlocks';


const _hostOfBlock = new WeakMap<HTMLElement, RenderedBlocks>();

/** True when some selection range touches [from, to]: the source shows there. */
function _touches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some(range => range.from <= to && range.to >= from);
}


// Widgets

class BlockWidget extends WidgetType {
  constructor(readonly source: string, readonly isTable: boolean) {
    super();
  }

  eq(other: BlockWidget) {
    return other.source === this.source && other.isTable === this.isTable;
  }

  toDOM(view: EditorView) {
    const dom = document.createElement('div');
    dom.className = 'cm-md-block';
    const host = view.state.facet(renderedBlocks);
    if (host) {
      _hostOfBlock.set(dom, host);
      host.mount(dom, this.source);
    }
    // a click outside the block's own controls enters the source, at the line drawn under the pointer
    dom.addEventListener('mousedown', event => {
      if (event.button !== 0 || (event.target instanceof Element && event.target.closest('a, button, input, select, textarea, [role="button"]')))
        return;
      event.preventDefault();
      const anchor = this._sourceLineAt(view.state, view.posAtDOM(dom), dom, event);
      view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: 'select.pointer' });
      view.focus();
    });
    return dom;
  }

  destroy(dom: HTMLElement) {
    _hostOfBlock.get(dom)?.unmount(dom);
  }

  // until the block is measured: a line of text per source line, up to 30, and the block's frame
  get estimatedHeight() {
    let lines = 1;
    for (let i = this.source.indexOf('\n'); i !== -1 && lines < 30; i = this.source.indexOf('\n', i + 1)) lines++;
    return 24 * lines + 16;
  }

  // the block's controls (copy, links, toggles) keep their events; the mousedown above handles the rest
  ignoreEvent() {
    return true;
  }

  /**
   * Start of the source line drawn under the pointer. The rendered lines are the source lines less the markup: a table
   * draws its rows without the delimiter row, a fence its code without the fence lines. A table row is found by its
   * index, a code line by the line height; anything else (a diagram) by the fraction of the block's height.
   */
  private _sourceLineAt(state: EditorState, from: number, dom: HTMLElement, event: MouseEvent): number {
    const { doc } = state;
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(Math.min(from + this.source.length, doc.length)).number;
    const shown = this.isTable
      ? [first, ...Array.from({ length: Math.max(0, last - first - 1) }, (_, i) => first + 2 + i)]
      : Array.from({ length: Math.max(1, last - first - 1) }, (_, i) => Math.min(first + 1 + i, last));

    let index: number;
    const target = event.target instanceof Element ? event.target : null;
    const row = this.isTable ? target?.closest('tr') : null;
    const code = this.isTable ? null : target?.closest('code');
    if (row) {
      index = Array.from(dom.querySelectorAll('tr')).indexOf(row);
    } else if (code) {
      const { top } = code.getBoundingClientRect();
      const { paddingTop, lineHeight } = getComputedStyle(code);
      index = Math.floor((event.clientY - top - (parseFloat(paddingTop) || 0)) / (parseFloat(lineHeight) || 1));
    } else {
      const { top, height } = dom.getBoundingClientRect();
      index = Math.floor((event.clientY - top) / (height || 1) * shown.length);
    }
    return doc.line(shown[Math.min(shown.length - 1, Math.max(0, index))]).from;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const dom = document.createElement('span');
    dom.className = 'cm-md-bullet';
    return dom;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const dom = document.createElement('span');
    dom.className = 'cm-md-rule';
    return dom;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }

  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }

  toDOM(view: EditorView) {
    const dom = document.createElement('input');
    dom.type = 'checkbox';
    dom.className = 'cm-md-checkbox';
    dom.checked = this.checked;
    dom.onmousedown = event => event.preventDefault(); // the selection stays where it is
    dom.onclick = event => {
      event.preventDefault();
      const at = view.posAtDOM(dom);
      const marker = view.state.sliceDoc(at, at + 3);
      if (/^\[[ xX]]$/.test(marker))
        view.dispatch({ changes: { from: at + 1, to: at + 2, insert: marker[1] === ' ' ? 'x' : ' ' }, userEvent: 'input' });
    };
    return dom;
  }

  ignoreEvent() {
    return true;
  }
}

class ImageWidget extends WidgetType {
  constructor(readonly url: string, readonly alt: string) {
    super();
  }

  eq(other: ImageWidget) {
    return other.url === this.url && other.alt === this.alt;
  }

  toDOM(view: EditorView) {
    const dom = document.createElement('img');
    dom.className = 'cm-md-image';
    dom.src = this.url;
    dom.alt = this.alt;
    dom.title = this.alt;
    dom.onload = () => view.requestMeasure();
    return dom;
  }
}

const _bulletWidget = Decoration.replace({ widget: new BulletWidget() });
const _ruleWidget = Decoration.replace({ widget: new RuleWidget() });
const _hidden = Decoration.replace({});


// Blocks: a state field, as only a field may replace line breaks

function _blockDecorations(state: EditorState): DecorationSet {
  if (!state.facet(renderedBlocks)) return Decoration.none;
  const { doc } = state;
  const out: Range<Decoration>[] = [];

  // top-level nodes only: a block inside a list or a quote does not start at the start of its lines
  for (let node = syntaxTree(state).topNode.firstChild; node; node = node.nextSibling) {
    const { name, from, to } = node;
    if (name !== 'FencedCode' && name !== 'Table') continue;
    if (_touches(state, from, to)) continue;
    if (name === 'FencedCode' && node.getChildren('CodeMark').length < 2) continue; // no closing fence yet: still being written
    if (doc.lineAt(from).from !== from) continue;
    out.push(Decoration.replace({ widget: new BlockWidget(doc.sliceString(from, to), name === 'Table'), block: true }).range(from, doc.lineAt(to).to));
  }
  return Decoration.set(out);
}

const _blockField = StateField.define<DecorationSet>({
  create: _blockDecorations,
  update: (decorations, tr) =>
    (tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state))
      ? _blockDecorations(tr.state)
      : decorations,
  provide: field => EditorView.decorations.from(field),
});


// Inline: a view plugin, over the visible ranges only

const _headingLevels: Record<string, number> = {
  ATXHeading1: 1, ATXHeading2: 2, ATXHeading3: 3, ATXHeading4: 4, ATXHeading5: 5, ATXHeading6: 6, SetextHeading1: 1, SetextHeading2: 2,
};

const _inlineClasses: Record<string, string> = {
  Emphasis: 'cm-md-em', StrongEmphasis: 'cm-md-strong', Strikethrough: 'cm-md-strike', InlineCode: 'cm-md-code',
};

function _inlineDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const { doc } = state;
  const out: Range<Decoration>[] = [];

  const touches = (from: number, to: number) => _touches(state, from, to);
  const lineTouches = (pos: number) => {
    const line = doc.lineAt(pos);
    return touches(line.from, line.to);
  };
  const hide = (from: number, to: number) => {
    if (to > from) out.push(_hidden.range(from, to));
  };
  const hideWithSpace = (from: number, to: number) => hide(from, doc.sliceString(to, to + 1) === ' ' ? to + 1 : to);
  const lineClasses = (from: number, to: number, className: string, clampFrom: number, clampTo: number) => {
    for (let pos = Math.max(from, clampFrom); pos <= Math.min(to, clampTo);) {
      const line = doc.lineAt(pos);
      out.push(Decoration.line({ class: className }).range(line.from));
      pos = line.to + 1;
    }
  };

  const tree = syntaxTree(state);
  for (const visible of view.visibleRanges)
    tree.iterate({
      from: visible.from, to: visible.to,
      enter: node => {
        const { name, from, to } = node;

        const headingLevel = _headingLevels[name];
        if (headingLevel) {
          out.push(Decoration.line({ class: 'cm-md-h cm-md-h' + headingLevel }).range(doc.lineAt(from).from));
          return;
        }

        const inlineClass = _inlineClasses[name];
        if (inlineClass) {
          out.push(Decoration.mark({ class: inlineClass }).range(from, to));
          return;
        }

        switch (name) {

          case 'HeaderMark': {
            const heading = node.node.parent;
            if (!heading || lineTouches(from)) return;
            if (heading.name.startsWith('Setext')) out.push(Decoration.mark({ class: 'cm-md-dim' }).range(from, to));
            else if (from === heading.from) hideWithSpace(from, to);
            else hide(from, to);
            return;
          }

          case 'EmphasisMark':
          case 'StrikethroughMark':
          case 'CodeMark': {
            // a CodeMark is also a fence: only the backticks of inline code hide
            const parent = node.node.parent;
            if (!parent || (name === 'CodeMark' && parent.name !== 'InlineCode')) return;
            if (!touches(parent.from, parent.to)) hide(from, to);
            return;
          }

          case 'Link': {
            const marks = node.node.getChildren('LinkMark');
            const url = node.node.getChild('URL');
            if (marks.length < 2) return false;
            const textFrom = marks[0].to, textTo = marks[1].from;
            if (textTo > textFrom)
              out.push(Decoration.mark({ class: 'cm-md-link', ...(url && { attributes: { 'data-href': doc.sliceString(url.from, url.to) } }) }).range(textFrom, textTo));
            // a link whose destination runs onto the next line stays as source: a plugin may not hide a line break
            if (touches(from, to) || doc.lineAt(marks[1].from).to < to) {
              if (url) out.push(Decoration.mark({ class: 'cm-md-dim' }).range(url.from, url.to));
            } else if (url) {
              hide(marks[0].from, marks[0].to);
              hide(marks[1].from, to);
            }
            return;
          }

          case 'Image': {
            const url = node.node.getChild('URL');
            if (!url || touches(from, to) || doc.lineAt(from).number !== doc.lineAt(to).number) return false;
            const href = doc.sliceString(url.from, url.to);
            if (!/^(https?:|data:image\/|\/)/i.test(href)) return false; // what the browser can load as is; a relative path stays as source
            const marks = node.node.getChildren('LinkMark');
            const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : '';
            out.push(Decoration.replace({ widget: new ImageWidget(href, alt) }).range(from, to));
            return false;
          }

          case 'URL': {
            // bare and <bracketed> links; the URL of a Link or an Image is handled there
            const parent = node.node.parent;
            if (parent && (parent.name === 'Link' || parent.name === 'Image')) return;
            out.push(Decoration.mark({ class: 'cm-md-link', attributes: { 'data-href': doc.sliceString(from, to) } }).range(from, to));
            return;
          }

          case 'Blockquote':
            lineClasses(from, to, 'cm-md-quote', visible.from, visible.to);
            return;

          case 'QuoteMark':
            if (!lineTouches(from)) hideWithSpace(from, to);
            return;

          case 'ListItem': {
            // hanging indent: the wrapped lines of an item align with its text, not with its mark. The widths are the
            // ones the theme gives the pieces: 0.6em per indent space (code font), then the mark's column.
            const mark = node.node.getChild('ListMark');
            const line = doc.lineAt(from);
            if (!mark || mark.to > line.to || doc.sliceString(line.from, mark.from).trim()) return;
            const lead = mark.from - line.from;
            const markEm = node.node.getChild('Task') ? 1.4 : 2;
            const hang = (lead * 0.6 + markEm).toFixed(2);
            out.push(Decoration.line({ attributes: { style: `padding-inline-start:${hang}em;text-indent:-${hang}em` } }).range(line.from));
            if (lead) out.push(Decoration.mark({ class: 'cm-md-indent' }).range(line.from, mark.from));
            return;
          }

          case 'ListMark': {
            const item = node.node.parent;
            if (!item) return;
            const isTask = !!item.getChild('Task');
            const withSpace = doc.sliceString(to, to + 1) === ' ' ? to + 1 : to;
            if (isTask && !lineTouches(from)) hide(from, withSpace);
            else if (item.parent?.name === 'BulletList' && !isTask && !touches(from, to)) out.push(_bulletWidget.range(from, withSpace));
            else out.push(Decoration.mark({ class: isTask ? 'cm-md-dim' : 'cm-md-listmark' }).range(from, to));
            return;
          }

          case 'TaskMarker': {
            const checked = doc.sliceString(from + 1, from + 2) !== ' ';
            if (!touches(from, to)) out.push(Decoration.replace({ widget: new CheckboxWidget(checked) }).range(from, to));
            return;
          }

          case 'HorizontalRule':
            if (!lineTouches(from)) out.push(_ruleWidget.range(from, to));
            return;

          case 'FencedCode':
          case 'CodeBlock':
            lineClasses(from, to, 'cm-md-codeline', visible.from, visible.to);
            return;

          case 'CodeInfo':
            out.push(Decoration.mark({ class: 'cm-md-dim' }).range(from, to));
            return;

          case 'Table':
            lineClasses(from, to, 'cm-md-tableline', visible.from, visible.to);
            return;

          case 'HTMLBlock':
          case 'HTMLTag':
          case 'Comment':
          case 'CommentBlock':
            out.push(Decoration.mark({ class: 'cm-md-dim' }).range(from, to));
            return;
        }
      },
    });

  return Decoration.set(out, true);
}

const _inlinePlugin = ViewPlugin.fromClass(class {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = _inlineDecorations(view);
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged || update.selectionSet || syntaxTree(update.startState) !== syntaxTree(update.state))
      this.decorations = _inlineDecorations(update.view);
  }
}, {
  decorations: plugin => plugin.decorations,
});


// Links open on Ctrl/Cmd+click: a plain click places the caret
const _linkClicks = EditorView.domEventHandlers({
  mousedown: event => {
    const link = event.target instanceof Element ? event.target.closest('.cm-md-link[data-href]') : null;
    const href = link?.getAttribute('data-href');
    if (!href || !/^(https?:|mailto:)/i.test(href) || !(event.ctrlKey || event.metaKey)) return false;
    window.open(href, '_blank', 'noopener,noreferrer');
    event.preventDefault();
    return true;
  },
});


// Look: where one source line is one drawn line, Live preview and Reading agree. The numbers are the ones the chat's
// Markdown stylesheet (src/common/styles/GithubMarkdown.css) gives the same thing, restated by hand: the rule each
// copies is named beside it. Sizes are in em of the text around them. That stylesheet scopes its colors to its own
// class, so the four this look shares are restated per color scheme. Spacing stays this look's own: a paragraph is
// spaced by its blank lines, and a heading by a small padding.
const _theme = EditorView.theme({

  '[data-joy-color-scheme="light"] &': { '--md-border': '#d0d7de', '--md-neutral': 'rgba(175,184,193,0.2)', '--md-muted': '#656d76', '--md-accent': '#0969da' },
  '[data-joy-color-scheme="dark"] &': { '--md-border': '#30363d', '--md-neutral': 'rgba(110,118,129,0.4)', '--md-muted': '#848d97', '--md-accent': '#2f81f7' },

  // headings
  '.cm-md-h': { fontWeight: '600', lineHeight: '1.25' },
  '.cm-md-h1': { fontSize: '2em', paddingTop: '0.4em', paddingBottom: '0.2em' },
  '.cm-md-h2': { fontSize: '1.5em', paddingTop: '0.4em', paddingBottom: '0.15em' },
  '.cm-md-h3': { fontSize: '1.25em', paddingTop: '0.4em', paddingBottom: '0.1em' },
  '.cm-md-h4': { paddingTop: '0.4em' },
  '.cm-md-h5': { fontSize: '0.875em', paddingTop: '0.4em' },
  '.cm-md-h6': { fontSize: '0.85em', paddingTop: '0.4em', color: 'var(--md-muted)' },

  // inline
  '.cm-md-em': { fontStyle: 'italic' },
  '.cm-md-strong': { fontWeight: '600' }, // b, strong
  '.cm-md-strike': { textDecoration: 'line-through' },
  '.cm-md-code': { // code
    fontFamily: 'var(--joy-fontFamily-code)',
    fontSize: '0.85em',
    backgroundColor: 'var(--md-neutral)',
    borderRadius: '6px',
    padding: '0.2em 0.4em',
  },
  '.cm-md-link': { color: 'var(--md-accent)' }, // a
  '.cm-md-link:hover': { textDecoration: 'underline' },
  '.cm-md-dim': { color: 'var(--joy-palette-text-tertiary)' },

  // lists (ul, ol: padding-left 2em): the mark has a column of 2em, which the hanging indent of list lines is computed
  // from; a bullet is the chat's circle, a number or a mark shown as source ends where the column does
  '.cm-md-bullet': { display: 'inline-block', width: '2em', textIndent: '0' },
  '.cm-md-bullet::before': {
    content: '""',
    display: 'inline-block',
    boxSizing: 'border-box',
    width: '0.36em',
    height: '0.36em',
    marginInlineStart: '1.14em',
    verticalAlign: '0.14em',
    border: '1px solid currentColor',
    borderRadius: '50%',
  },
  '.cm-md-listmark': { display: 'inline-block', minWidth: '1.72em', textIndent: '0', textAlign: 'end', fontVariantNumeric: 'tabular-nums' },
  '.cm-md-indent': { fontFamily: 'var(--joy-fontFamily-code)', letterSpacing: '0' },
  '.cm-md-block, .cm-md-image, .cm-md-rule': { textIndent: '0' },
  '.cm-md-checkbox': {
    width: '1em',
    height: '1em',
    margin: '0 0.15em 0 0',
    verticalAlign: '-0.12em',
    cursor: 'pointer',
    accentColor: 'var(--joy-palette-primary-solidBg)',
  },

  // quote, rule
  '.cm-md-quote': { // blockquote
    borderLeft: '0.25em solid var(--md-border)',
    paddingLeft: '1em',
    color: 'var(--md-muted)',
  },
  '.cm-md-rule': { // hr
    display: 'inline-block',
    width: '100%',
    height: '0.25em',
    verticalAlign: 'middle',
    backgroundColor: 'var(--md-border)',
  },

  // blocks, as source: nested ones, and top-level ones while the selection is in them
  '.cm-md-codeline, .cm-md-tableline': {
    fontFamily: 'var(--joy-fontFamily-code)',
    fontSize: '0.875em',
    backgroundColor: 'var(--joy-palette-background-level1)',
    paddingInline: '0.75em',
  },

  // blocks, rendered: under the chat's text rules, not the wrapping of the editor's lines (a table would break inside words)
  '.cm-md-block': {
    cursor: 'text',
    overflowWrap: 'normal',
    wordBreak: 'normal',
  },
  '.cm-md-image': {
    maxWidth: '100%',
    maxHeight: '32rem',
    borderRadius: 'var(--joy-radius-sm)',
    verticalAlign: 'top',
  },

});


export const livePreview = [_blockField, _inlinePlugin, _linkClicks, _theme];
