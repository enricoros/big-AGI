/**
 * The CodeMirror view behind TextEditor. Every CodeMirror import lives in this folder, which is reached only through
 * the lazy import in ../TextEditor.tsx.
 *
 * The view is created once per mount and destroyed in the same effect's cleanup (strict mode mounts twice in
 * development); later prop changes reconfigure it. Callbacks are read from the latest props when a key or a change
 * fires, so the extensions are never rebuilt.
 *
 * The view's extensions are composed here, in compartments reconfigured from the props they read: the mode (Source adds
 * nothing to the text, Live adds the Markdown language and the live preview), the language (the formatting keys of a
 * Markdown text) and the options (placeholder, labels).
 * Rendered blocks are Markdown drawn with the chat's renderer: a feature mounts them through the rendered blocks
 * facet, and this component portals into them.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';

import { Compartment, type Extension, Prec } from '@codemirror/state';
import { type BlockInfo, EditorView, drawSelection, dropCursor, keymap, placeholder as placeholderText } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { search, searchKeymap, searchPanelOpen } from '@codemirror/search';

import type { ContentScaling } from '~/common/app.theme';

import type { TextEditorHandle, TextEditorMode, TextEditorProps } from '../editor.types';
import type { TextEditorViewProps } from '../TextEditor';
import { RenderedText } from '../RenderedText';

import { createRenderedBlocks, renderedBlocks } from './codemirror.renderedBlocks';
import { createTextState, externalTextSpec, stateText, userEdit } from './codemirror.text';
import { editorLook } from './codemirror.theme';
import { livePreview } from './codemirror.livePreview';
import { markdownFormattingKeys, markdownLanguageSupport } from './codemirror.markdown';


const _mountStyle: React.CSSProperties = { height: '100%' }; // inline: the root is as tall as the text; fill: the root fills its container

const _nothing: Extension = [];
const _markdownLive: Extension = [markdownLanguageSupport, livePreview];

function _languageExtension(language: TextEditorProps['language']): Extension {
  return language === 'markdown' ? markdownFormattingKeys : _nothing;
}

function _optionsExtension({ placeholder, ariaLabel, enterKeyHint }: Pick<TextEditorProps, 'placeholder' | 'ariaLabel' | 'enterKeyHint'>): Extension {
  return [
    placeholder ? placeholderText(placeholder) : [],
    // prose, not code: the browser's writing aids, as in a text area
    EditorView.contentAttributes.of({
      spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences',
      ...(ariaLabel && { 'aria-label': ariaLabel }),
      ...(enterKeyHint && { enterkeyhint: enterKeyHint }),
    }),
  ];
}

/** Source and Live are this view, reconfigured; Reading hides it and leaves the last of the two in place. */
function _modeExtension(mode: Exclude<TextEditorMode, 'reading'>): Extension {
  return mode === 'live' ? _markdownLive : _nothing;
}

/**
 * A press on the text of a view that does not hold the focus is left to the browser, which focuses the text and
 * places the caret. CodeMirror would cancel the press and focus by script, and Chrome checks the spelling only in a
 * field whose focus came from a user gesture: without this, a click never brings the spelling marks a text area
 * gets. Widgets (not editable) and presses with a modifier keep CodeMirror's handling.
 */
function _leavePressToBrowser(view: EditorView, event: MouseEvent) {
  if (event.button !== 0 || event.detail !== 1 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || view.hasFocus) return;
  const { target } = event;
  if (!(target instanceof Element) || !view.contentDOM.contains(target)) return;
  const widget = target.closest('[contenteditable="false"]');
  if (widget && view.contentDOM.contains(widget)) return;
  // CodeMirror takes a caret at the very start, right after a focus, for the browser's default, and restores its
  // own: its own is made that place
  if (view.posAtCoords({ x: event.clientX, y: event.clientY }) === 0)
    view.dispatch({ selection: { anchor: 0 } });
  event.stopPropagation();
}

/** A block of the view's heights as lines: one line, or the lines a rendered block of Live preview stands for. */
function _blockLines(view: EditorView, block: BlockInfo) {
  const first = view.state.doc.lineAt(block.from).number - 1;
  return { first, count: view.state.doc.lineAt(block.to).number - first };
}

/** The scroll offset that shows a place in the text (../editor.place.ts) at the top of a view that scrolls itself. */
function _scrollTopAt(view: EditorView, place: number): number {
  const { doc } = view.state;
  const block = view.lineBlockAt(doc.line(Math.min(Math.max(Math.floor(place), 0), doc.lines - 1) + 1).from);
  const { first, count } = _blockLines(view, block);
  return view.documentPadding.top + block.top + block.height * Math.min(Math.max((place - first) / count, 0), 1);
}


/** A block that Live preview draws in place of its source; the view re-measures when its height changes (diagrams render late). */
const RenderedBlock = React.memo(function RenderedBlock(props: {
  dom: HTMLElement,
  source: string,
  contentScaling: ContentScaling,
  onResize: () => void,
}) {
  const { dom, onResize } = props;
  React.useEffect(() => {
    const observer = new ResizeObserver(onResize);
    observer.observe(dom);
    return () => observer.disconnect();
  }, [dom, onResize]);

  return <RenderedText text={props.source} language='markdown' contentScaling={props.contentScaling} />;
});


const CodeMirrorEditor = React.forwardRef<TextEditorHandle, TextEditorViewProps>(function CodeMirrorEditor(props, ref) {

  // state
  const mountRef = React.useRef<HTMLDivElement>(null);
  const viewRef = React.useRef<EditorView | null>(null);
  const [compartments] = React.useState(() => ({ language: new Compartment(), options: new Compartment(), mode: new Compartment() }));
  const [blocks] = React.useState(createRenderedBlocks);
  const mountedBlocks = React.useSyncExternalStore(blocks.subscribe, blocks.getSnapshot);
  const scrollTopRef = React.useRef(0); // as last seen showing: hidden, the view reads 0

  // the latest props, for the handlers the view calls
  const propsRef = React.useRef(props);
  propsRef.current = props;


  // [effect] create the view, destroy it on unmount
  React.useLayoutEffect(() => {
    const parent = mountRef.current;
    if (!parent) return;
    const initial = propsRef.current;

    const view = new EditorView({
      parent,
      state: createTextState(initial.value, [
        compartments.language.of(_languageExtension(initial.language)),
        compartments.options.of(_optionsExtension(initial)),
        compartments.mode.of(_modeExtension(initial.mode === 'live' ? 'live' : 'source')),
        renderedBlocks.of(blocks),
        history(),
        drawSelection(),
        dropCursor(),
        EditorView.lineWrapping,
        search({ top: true }),
        editorLook,

        // the host's keys run before every keymap (Enter, Mod-Enter and Escape all have default commands); a key the
        // host handled goes no further. An Enter that commits an input method composition belongs to the IME.
        Prec.highest(EditorView.domEventHandlers({
          keydown: event => {
            if (event.key !== 'Enter' || event.isComposing || !propsRef.current.onEnter?.({ shift: event.shiftKey, ctrl: event.ctrlKey }))
              return false;
            event.stopPropagation();
            return true;
          },
        })),
        Prec.highest(keymap.of([
          { key: 'Escape', run: view => !searchPanelOpen(view.state) && (propsRef.current.onEscape?.() ?? false), stopPropagation: true },
        ])),
        keymap.of([...historyKeymap, ...searchKeymap, ...defaultKeymap]),

        // emit each edit of the user's with the text it was made on; the host's own value is not echoed back
        EditorView.updateListener.of(update => {
          for (const tr of update.transactions) {
            const edit = userEdit(tr);
            if (edit) propsRef.current.onChange?.(edit.text, edit.previous);
          }
        }),

        // the view's own scroll offset (a fill layout's), for the place it leaves when Reading hides it
        EditorView.domEventObservers({
          scroll: (event, view) => {
            if (event.target === view.scrollDOM) scrollTopRef.current = view.scrollDOM.scrollTop;
          },
        }),
      ]),
    });
    viewRef.current = view;

    // before CodeMirror's own handler, which is on the content
    view.dom.addEventListener('mousedown', event => _leavePressToBrowser(view, event), true);

    // start where the text area shown while this view loaded left off, else autoFocus
    const carried = initial.carry.current;
    if (carried) {
      const length = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(carried.anchor, length), head: Math.min(carried.head, length) } });
    }
    if (carried ? carried.focused : initial.autoFocus) view.focus();

    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, [blocks, compartments]);

  // [effect] value: skip the string the host has (the last one emitted or applied), apply any other
  const { value } = props;
  React.useLayoutEffect(() => {
    const view = viewRef.current;
    if (view && value !== stateText(view.state))
      view.dispatch(externalTextSpec(view.state, value));
  }, [value]);

  // [effect] mode: reconfigure between Source and Live, before the paint; the view anchors its top line through the
  // change of line heights. In a fill layout the view scrolls itself: when Reading hides it, it leaves the place in the
  // text at its top (from the offset it last showed), and when it shows again, it opens at the place Reading left.
  const { mode, layout, place } = props;
  React.useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const fill = layout === 'fill';
    if (mode === 'reading') {
      if (fill) {
        const height = scrollTopRef.current - view.documentPadding.top;
        const block = view.lineBlockAtHeight(height);
        const { first, count } = _blockLines(view, block);
        place.current = first + count * (block.height > 0 ? Math.min(Math.max((height - block.top) / block.height, 0), 1) : 0);
      }
      return;
    }
    view.dispatch({ effects: compartments.mode.reconfigure(_modeExtension(mode)) });
    if (!fill || place.current === null) return;

    // there by the heights the view has, before the paint; then once per frame until the offset holds, as the view
    // shown again estimates its heights anew, draws its rendered blocks late, and its first measure does not hold the
    // line at the top
    const target = place.current;
    place.current = null;
    view.scrollDOM.scrollTop = _scrollTopAt(view, target);
    let frames = 8, left = false;
    const settle = () => view.requestMeasure({
      read: view => _scrollTopAt(view, target),
      write: (scrollTop, view) => {
        if (left) return;
        const moved = Math.abs(view.scrollDOM.scrollTop - scrollTop) > 1;
        view.scrollDOM.scrollTop = scrollTop;
        if (moved && --frames > 0) requestAnimationFrame(settle);
      },
    });
    settle();
    return () => {
      left = true;
    };
  }, [compartments, layout, mode, place]);

  // [effect] reconfigure
  const { language, placeholder, ariaLabel, enterKeyHint } = props;
  React.useEffect(() => {
    viewRef.current?.dispatch({ effects: compartments.language.reconfigure(_languageExtension(language)) });
  }, [compartments, language]);

  React.useEffect(() => {
    viewRef.current?.dispatch({ effects: compartments.options.reconfigure(_optionsExtension({ placeholder, ariaLabel, enterKeyHint })) });
  }, [ariaLabel, compartments, enterKeyHint, placeholder]);


  // handle
  React.useImperativeHandle(ref, () => ({
    focus: (caret?: 'end') => {
      const view = viewRef.current;
      if (!view) return;
      if (caret === 'end') view.dispatch({ selection: { anchor: view.state.doc.length } });
      view.focus();
    },
  }), []);

  const handleBlockResize = React.useCallback(() => viewRef.current?.requestMeasure(), []);


  // not drawn while Reading shows the same text: ids inside a drawing (a diagram's arrow markers) are page-wide, and
  // Reading's copy would point at this hidden one
  return <>
    <div ref={mountRef} style={_mountStyle} />
    {mode !== 'reading' && mountedBlocks.map(block => createPortal(
      <RenderedBlock dom={block.dom} source={block.source} contentScaling={props.contentScaling} onResize={handleBlockResize} />,
      block.dom,
      block.key,
    ))}
  </>;
});

export default CodeMirrorEditor;
