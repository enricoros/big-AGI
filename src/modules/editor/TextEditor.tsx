/**
 * TextEditor: the one editor for long text. It edits the string it is given, in the mode the host gives; it persists
 * nothing. Contract: ./editor.types.ts.
 *
 * Modes: Source (the text as it is) and Live preview are the CodeMirror view, reconfigured. Reading draws the value
 * with the chat's block renderer, while the view stays mounted and hidden, so a visit to Reading keeps selection and
 * undo. Filling its container, each scrolls itself, and a switch keeps the place in the text (./editor.place.ts). The
 * focus follows the mode, unless it is elsewhere in the page. Plain text has one mode, its source. The host draws the
 * mode switch, TextEditorModeSwitch below, where it wants it.
 *
 * Loading: the CodeMirror view (./codemirror/) is reached only through the lazy import below, so it is in no route's
 * first load. While it loads, and if its chunk cannot load, the text is edited in a plain text area bound to the same
 * value, with the same Enter and Escape keys and the same handle; the editor that replaces it starts where it left off
 * (selection and focus). Reading needs no CodeMirror.
 */
import * as React from 'react';

import { Button, styled, Textarea, ToggleButtonGroup } from '@mui/joy';

import { importRetry, isChunkLoadError } from '~/common/util/errorUtils';
import { posthogCaptureException } from '~/common/components/3rdparty/PostHogAnalytics';
import { themeScalingMap } from '~/common/app.theme';

import type { TextEditorHandle, TextEditorMode, TextEditorProps } from './editor.types';
import { RenderedText } from './RenderedText';
import { drawnBlocks, interpolate, readingAnchors } from './editor.place';
import { lineBreakOf, withLineBreaks } from './editor.lineBreaks';


// the text at the chat's scale, as Reading and Live blocks draw it; a fill editor takes its container's height and
// keeps its width: a drawn block wider than it scrolls inside itself
const EditorRoot = styled('div')({
  minWidth: 0,
  '--Blocks-gutter': '0px', // drawn blocks start at the host's inset, also inside a chat message
  ...Object.fromEntries(Object.entries(themeScalingMap).map(([scaling, { blockFontSize, blockLineHeight }]) => [
    `&[data-scaling="${scaling}"]`, { fontSize: `var(--joy-fontSize-${blockFontSize})`, lineHeight: blockLineHeight },
  ])),
  '&[data-layout="fill"]': {
    height: '100%',
    display: 'grid',
    gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)',
  },
});

const ReadingSurface = styled('div')({
  minWidth: 0,
  outline: 'none',
  padding: 'var(--TextEditor-paddingBlock, 0px) var(--TextEditor-paddingInline, 0px)',
  '[data-layout="fill"] > &': {
    overflow: 'auto',
  },
});


/** The keys the host claims, routed as the CodeMirror view routes them: every Enter to onEnter, Escape to onEscape. */
function _routeHostKeys(event: React.KeyboardEvent, onEnter: TextEditorProps['onEnter'], onEscape: TextEditorProps['onEscape']) {
  if (event.nativeEvent.isComposing) return;
  const handled = event.key === 'Enter' ? onEnter?.({ shift: event.shiftKey, ctrl: event.ctrlKey })
    : event.key === 'Escape' ? onEscape?.()
      : false;
  if (!handled) return;
  event.preventDefault();
  event.stopPropagation();
}


const _plainSx = {
  fontSize: 'inherit',
  lineHeight: 'inherit',
  color: 'inherit',
  backgroundColor: 'transparent',
  '--Textarea-paddingBlock': 'var(--TextEditor-paddingBlock, 0px)',
  '--Textarea-paddingInline': 'var(--TextEditor-paddingInline, 0px)',
  '--Textarea-focusedThickness': '0px',
} as const;

const _plainFillSx = {
  ..._plainSx,
  height: '100%',
  overflow: 'auto',
} as const;


/**
 * The props of the editors this entry mounts: the host's, plus where the text area shown while the view loaded left
 * off (the text area writes it when it is replaced; the editor that replaces it starts there), and the place in the
 * text across Reading in a fill layout (./editor.place.ts: the view leaves it when Reading shows, and opens at the
 * one Reading leaves).
 */
export interface TextEditorViewProps extends TextEditorProps {
  carry: React.MutableRefObject<{ anchor: number, head: number, focused: boolean } | null>; // anchor after head: a backward selection
  place: React.MutableRefObject<number | null>;
}


const PlainTextEditor = React.forwardRef<TextEditorHandle, TextEditorViewProps>(function PlainTextEditor(props, ref) {

  const rootRef = React.useRef<HTMLDivElement>(null);
  const propsRef = React.useRef(props);
  propsRef.current = props;

  // the text as the host has it (the last string received as value, or emitted) and the line break it keeps: the text
  // area holds the lines joined by '\n', as the DOM normalizes its value, and every edit goes back in that break
  const hostRef = React.useRef({ text: props.value, lineBreak: lineBreakOf(props.value) });

  // [effect] a value other than the host's copy is the host's change, and brings its own line break
  const { value } = props;
  React.useLayoutEffect(() => {
    if (value !== hostRef.current.text)
      hostRef.current = { text: value, lineBreak: lineBreakOf(value) };
  }, [value]);

  const emit = React.useCallback((lines: string) => {
    const previous = hostRef.current;
    const text = withLineBreaks(lines, previous.lineBreak);
    hostRef.current = { text, lineBreak: previous.lineBreak };
    propsRef.current.onChange?.(text, previous.text);
  }, []);

  // [effect] start where the text area this one replaces left off (the view's chunk failed), else autoFocus; on
  // unmount, leave this one's place for the editor that replaces it (the view, when its chunk arrives)
  const { carry } = props;
  React.useLayoutEffect(() => {
    const textarea = rootRef.current?.querySelector('textarea');
    if (!textarea) return;
    const carried = carry.current;
    if (carried) textarea.setSelectionRange(Math.min(carried.anchor, carried.head), Math.max(carried.anchor, carried.head), carried.anchor > carried.head ? 'backward' : 'forward');
    if (carried ? carried.focused : propsRef.current.autoFocus) textarea.focus();
    return () => {
      const { selectionStart, selectionEnd, selectionDirection } = textarea;
      const backward = selectionDirection === 'backward';
      carry.current = { anchor: backward ? selectionEnd : selectionStart, head: backward ? selectionStart : selectionEnd, focused: document.activeElement === textarea };
    };
  }, [carry]);

  React.useImperativeHandle(ref, () => ({
    focus: (caret?: 'end') => {
      const textarea = rootRef.current?.querySelector('textarea');
      if (caret === 'end') textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
      textarea?.focus();
    },
  }), []);

  const { onEnter, onEscape, enterKeyHint } = props;

  const handleChange = React.useCallback((event: React.ChangeEvent<HTMLTextAreaElement>) => {
    emit(event.target.value);
  }, [emit]);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent) => {
    _routeHostKeys(event, onEnter, onEscape);
  }, [onEnter, onEscape]);

  const slotProps = React.useMemo(() => ({ textarea: { enterKeyHint } }), [enterKeyHint]);

  return (
    <Textarea
      ref={rootRef}
      variant='plain'
      value={withLineBreaks(value, '\n')}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel}
      slotProps={slotProps}
      sx={props.layout === 'fill' ? _plainFillSx : _plainSx}
    />
  );
});


const LazyCodeMirrorEditor = React.lazy(() => importRetry(() => import('./codemirror/CodeMirrorEditor')).catch((error: unknown) => {
  // the chunk did not arrive (network, timeout): the plain text area until the page reloads, in place of the
  // boundary's forced reload; a module that threw stays an error
  if (!isChunkLoadError(error)) throw error;
  console.warn('[TextEditor] editor did not load, editing in a plain text area:', error);
  posthogCaptureException(error, { agi_domain: 'client-chunk-fallback', agi_runtime: 'browser', component: 'TextEditor' });
  return { default: PlainTextEditor };
}));


// mode switch: small and quiet
const _modes: { mode: TextEditorMode, label: string }[] = [
  { mode: 'source', label: 'Source' },
  { mode: 'live', label: 'Live' },
  { mode: 'reading', label: 'Reading' },
];

const _modeSwitchSx = {
  '--ButtonGroup-radius': 'var(--joy-radius-xs)',
  '--Button-minHeight': '1.5rem',
  '--Button-paddingInline': '0.5rem',
  '& > button': {
    fontSize: 'var(--joy-fontSize-xs)',
    fontWeight: 'var(--joy-fontWeight-md)',
    color: 'var(--joy-palette-text-tertiary)',
  },
  '& > button[aria-pressed="true"]': {
    color: 'var(--joy-palette-text-primary)',
  },
} as const;


/**
 * The mode switch, drawn by the host: under the text, in a header. A press takes no focus: focusText, called first,
 * brings the focus to the editor's text (the handle's focus), so the focus follows the mode. A plain-text editor has
 * no modes: its host draws no switch.
 */
export const TextEditorModeSwitch = React.memo(function TextEditorModeSwitch(props: {
  mode: TextEditorMode,
  onModeChange: (mode: TextEditorMode) => void,
  focusText: () => void,
}) {

  const { onModeChange, focusText } = props;

  const handleMouseDown = React.useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    focusText();
  }, [focusText]);

  const handleChange = React.useCallback((_event: React.MouseEvent, mode: TextEditorMode | null) => {
    if (mode) onModeChange(mode);
  }, [onModeChange]);

  return (
    <ToggleButtonGroup aria-label='Editor mode' size='sm' variant='plain' value={props.mode} onChange={handleChange} sx={_modeSwitchSx}>
      {_modes.map(({ mode, label }) => (
        <Button key={mode} value={mode} onMouseDown={handleMouseDown}>
          {label}
        </Button>
      ))}
    </ToggleButtonGroup>
  );
});


/**
 * Reading: the text drawn as in chat, not editable; selection and copy work. It holds the focus of the edit, so the
 * host's keys still reach the host, and buttons that keep a text field's focus keep this one's (data-agi-text-field).
 * Filling its container, it scrolls itself: it opens at the place in the text the editor showed, and leaves its own.
 */
function Reading(props: {
  surfaceRef: React.RefObject<HTMLDivElement>,
  text: string,
  language: TextEditorProps['language'],
  contentScaling: TextEditorProps['contentScaling'],
  ariaLabel: TextEditorProps['ariaLabel'],
  fill: boolean,
  place: TextEditorViewProps['place'],
  onKeyDown: (event: React.KeyboardEvent) => void,
}) {

  // the latest props: the text drawn when this closes
  const propsRef = React.useRef(props);
  propsRef.current = props;

  // [effect] open at the place the editor left, and stay there while the drawing changes height (the renderer and what
  // it draws load after the first frame) until the user scrolls; leave this one's place on closing, while the drawing
  // is still in the page
  const { surfaceRef, fill, place } = props;
  React.useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !fill) return;
    const anchors = () => readingAnchors(propsRef.current.text, propsRef.current.language === 'markdown', drawnBlocks(surface), surface.scrollHeight);

    let held = place.current; // the place to show; null once the user scrolls
    const topOf = (at: number) => { // where a place is, within what the surface can scroll to
      const { lines, tops } = anchors();
      return Math.max(0, Math.min(interpolate(lines, tops, at), surface.scrollHeight - surface.clientHeight));
    };
    const show = () => {
      if (held !== null) surface.scrollTop = topOf(held);
    };
    const release = () => {
      held = null;
      surface.style.removeProperty('overflow-anchor');
    };
    // a scroll to anywhere but the held place is the user's: the wheel, the scrollbar, a key, the browser's find
    const handleScroll = () => {
      if (held !== null && Math.abs(surface.scrollTop - topOf(held)) > 1) release();
    };

    // the browser's scroll anchoring would move the surface before the drawing's new height is seen here
    if (held !== null) surface.style.setProperty('overflow-anchor', 'none');
    show();
    const drawing = new ResizeObserver(show);
    if (surface.firstElementChild) drawing.observe(surface.firstElementChild);
    surface.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      drawing.disconnect();
      surface.removeEventListener('scroll', handleScroll);
      if (held !== null) {
        release(); // never scrolled: the place it opened at stands
        return;
      }
      const { lines, tops } = anchors();
      place.current = interpolate(tops, lines, surface.scrollTop);
    };
  }, [fill, place, surfaceRef]);

  return (
    <ReadingSurface ref={surfaceRef} tabIndex={-1} data-agi-text-field aria-label={props.ariaLabel} onKeyDown={props.onKeyDown}>
      <RenderedText text={props.text} language={props.language} contentScaling={props.contentScaling} />
    </ReadingSurface>
  );
}


export const TextEditor = React.forwardRef<TextEditorHandle, TextEditorProps>(function TextEditor(props, ref) {

  // state
  const rootRef = React.useRef<HTMLDivElement>(null);
  const editorRef = React.useRef<TextEditorHandle>(null);
  const carryRef: TextEditorViewProps['carry'] = React.useRef(null);
  const placeRef: TextEditorViewProps['place'] = React.useRef(null);
  const readingRef = React.useRef<HTMLDivElement>(null);
  const mode = props.language === 'markdown' ? props.mode : 'source';
  const reading = mode === 'reading';

  // the focus goes to what shows and leaves the page where it is, as the view's own focus does: a mode switch must not
  // scroll the page
  const focusShown = React.useCallback((caret?: 'end') => {
    if (readingRef.current) readingRef.current.focus({ preventScroll: true });
    else editorRef.current?.focus(caret);
  }, []);

  React.useImperativeHandle(ref, () => ({
    focus: focusShown,
  }), [focusShown]);

  // [effect] on a switch to or from Reading, the focus moves along
  const wasReadingRef = React.useRef(reading);
  React.useLayoutEffect(() => {
    if (wasReadingRef.current === reading) return;
    wasReadingRef.current = reading;
    const active = document.activeElement;
    if (!active || active === document.body || rootRef.current?.contains(active))
      focusShown();
  }, [focusShown, reading]);


  // handlers

  const { onEnter, onEscape } = props;

  const handleReadingKeyDown = React.useCallback((event: React.KeyboardEvent) => {
    // only while the surface itself holds the focus: Enter and Escape on a control drawn inside it (a copy button, a
    // link, a block's menu) belong to that control
    if (event.target === event.currentTarget)
      _routeHostKeys(event, onEnter, onEscape);
  }, [onEnter, onEscape]);


  return (
    <EditorRoot ref={rootRef} data-layout={props.layout} data-scaling={props.contentScaling}>

      {/* the editor, hidden while Reading shows */}
      <div hidden={reading}>
        <React.Suspense fallback={<PlainTextEditor ref={editorRef} {...props} mode={mode} carry={carryRef} place={placeRef} />}>
          <LazyCodeMirrorEditor ref={editorRef} {...props} mode={mode} carry={carryRef} place={placeRef} />
        </React.Suspense>
      </div>

      {reading && (
        <Reading
          surfaceRef={readingRef}
          text={props.value}
          language={props.language}
          contentScaling={props.contentScaling}
          ariaLabel={props.ariaLabel}
          fill={props.layout === 'fill'}
          place={placeRef}
          onKeyDown={handleReadingKeyDown}
        />
      )}

    </EditorRoot>
  );
});
