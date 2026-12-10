import * as React from 'react';

import type { SxProps } from '@mui/joy/styles/types';
import { Box, styled } from '@mui/joy';

import { lineHeightChatTextMd } from '~/common/app.theme';
import { importRetry, isChunkLoadError } from '~/common/util/errorUtils';
import { posthogCaptureException } from '~/common/components/3rdparty/PostHogAnalytics';

import { RenderMarkdownLite } from './RenderMarkdownLite';


const _liteDebugStyle: React.CSSProperties = { backgroundColor: 'red' }; // lite 'debug', when labsAdaptiveRendering is 'debug'


export interface RenderMarkdownRendererProps {
  content: string;

  /**
   * Optional flag to disable the markdown preprocessor. Useful for progressive
   * messages that are being rendered.
   *
   * OK: Very safe for Highlight/Strikeout.
   * MEH: A little loss for progressive rendering of inline formulas, but those regex are
   * extremely expensive and it's not worth to keep re-running them at every new input token.
   */
  disablePreprocessor?: boolean;

  /** Typed by a person, not generated: keeps line breaks, and indents and <tags> stay text. */
  userTextFlavor?: boolean;

  /**
   * Optionals function to enable interactive rendering of the markdown.
   * @param currentContent shall be equal to content
   * @param newContent the new markdown to put in place of the current content
   */
  replaceContent?: (currentContent: string, newContent: string) => void;

  /**
   * In-flux block measured by a render decay zone: receives the time spent parsing each render.
   */
  onParseCost?: (parseMs: number) => void;
}


/*
 * For performance reasons, we style this component here and copy the equivalent of 'props.sx' (the lineHeight) locally.
 */
const RenderMarkdownBox = styled(Box, { name: 'RenderMarkdownBox' })({
  // this is here for usage outside of the Blocks (which set it in `sx`)
  lineHeight: lineHeightChatTextMd,

  // patch the CSS
  // fontFamily: `inherit !important`,                    // (not needed anymore, as CSS is under our control) use the default font family
  // '--color-canvas-default': 'transparent !important',  // (not needed anymore) remove the default background color
  '& table': { width: 'inherit !important' },           // un-break auto-width (tables have 'max-content', which overflows)
});


/*
 * The renderer (react-markdown, its plugins and KaTeX: 128 kB gzip) loads lazily on purpose, KaTeX included.
 * Measured in Dec 2026 on production builds, with a 4x CPU throttle standing in for a slow phone:
 * - Static import (KaTeX split out): +52 kB on the first load of every app page. Content shows at most 0.2 s sooner,
 *   while the app paints its first frame later by the parse of the open chat, which moves before it: 0.35 s for 40
 *   messages, 1.4 s for 200 on the slow phone. 'Loading...' is that first frame.
 * - KaTeX on demand (requested by the first parse that finds math, TeX source shown until it arrives): a chat without
 *   math shows 0.5 s sooner on a cold slow-4G load, but a chat with math shows TeX source on every page load (80 ms
 *   on a desktop, 1.8 s on that load) and its formulas come later than now: two parses, the request after the first.
 * - Chunks that did not load, 30 days of production: none was a deploy that removed files. They were network
 *   failures, mostly phones right after a page load: hence importRetry, not fewer chunks.
 * What costs on a phone, lazy or static: every message of the open chat is parsed at load (1.45 s of 3.3 s for 200).
 */
const DynamicMarkdownRenderer = React.lazy(() => importRetry(() => import('./CustomMarkdownRenderer')).catch((error: unknown) => {
  // the chunk did not arrive (network, timeout): lite markdown until the page reloads, in place of the boundary's forced reload;
  // a module that threw stays an error
  if (!isChunkLoadError(error)) throw error;
  console.warn('[RenderMarkdown] renderer did not load, rendering lite markdown:', error);
  posthogCaptureException(error, { agi_domain: 'client-chunk-fallback', agi_runtime: 'browser', component: 'RenderMarkdown' });
  return { default: (props: RenderMarkdownRendererProps) => <RenderMarkdownLite content={props.content} /> };
}));

let _primerAttempted = false; // once per page

/**
 * Primes the lazy renderer: one attempt to render it, with nothing to show, when a reply is on its way (mounted beside
 * the placeholder of a message). The attempt is what makes React.lazy request the chunk and learn of it: a chunk that was
 * requested any other way leaves lazy to suspend on its first render all the same.
 *
 * Basically a fix for the perf harness (tools/develop/firefox-perf), which fills a Beam on a fresh page with replies that
 * arrive whole. When the first markdown block of a page is a completed reply, it suspends, and that reply is parsed again
 * at each reply that completes behind it. A page that streams its replies, or that shows an assistant message already,
 * does not get there: its first block suspends once, or not at all.
 *
 * Not at app load, on purpose: the first render of the open chat must find the renderer missing ('Loading...' is that
 * frame, see above).
 */
export function RenderMarkdownPrimer() {
  const [attempt, setAttempt] = React.useState(!_primerAttempted);
  React.useEffect(() => {
    _primerAttempted = true;
    setAttempt(false); // the request is out: nothing stays mounted
  }, []);
  return !attempt ? null : (
    <React.Suspense fallback={null}>
      <div hidden><DynamicMarkdownRenderer content='' /></div>
    </React.Suspense>
  );
}

export function RenderMarkdown(props: RenderMarkdownRendererProps & { lite?: boolean | 'debug', sx?: SxProps }) {
  const { lite, sx, ...rendererProps } = props;
  return (
    <RenderMarkdownBox
      // NOTE: we moved the `className='markdown-body'` to the CustomMarkdownRenderer, as we have an extra div,
      // which would require to change CSS rules
      // className='markdown-body' /* NOTE: see GithubMarkdown.css for the dark/light switch, synced with Joy's */
      sx={sx}
      style={lite === 'debug' ? _liteDebugStyle : undefined}
    >
      {lite ? (
        // in flux in a decayed render zone: skip the markdown parse
        <RenderMarkdownLite content={props.content} />
      ) : (
        <React.Suspense fallback={<div>Loading...</div>}>
          <DynamicMarkdownRenderer {...rendererProps} />
        </React.Suspense>
      )}
    </RenderMarkdownBox>
  );
}

export const RenderMarkdownMemo = React.memo(RenderMarkdown);
