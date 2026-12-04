import { Box, styled, Textarea } from '@mui/joy';

import { lineHeightChatTextMd } from '~/common/app.theme';


const blocksTextStyleSx = {
  // note: this will be used for non-blocks mainly (errors and other strings ourside of RenderXYX)
  lineHeight: lineHeightChatTextMd,

  // customize the text selection color (also in edit mode)
  '&::selection': {
    // backgroundColor: '#fc70c3',
    backgroundColor: 'var(--joy-palette-primary-solidBg)',
    color: 'var(--joy-palette-primary-solidColor)',
  },
};


/**
 * The inline gutter of blocks.
 *
 * A host of blocks (the chat message, the reasoning box, a document pane) pads itself by the gutter: its blocks line
 * up by default and draw no inline margin of their own. A surface that runs edge to edge (a code frame, a tool block,
 * an edit box) carries the `agi-blocks-bleed` class (app.styles.css) and pulls back over the gutter.
 * Outside a host there is no gutter: blocks sit flush, and nothing pulls back.
 * The gutter is narrower on mobile, where width is scarce.
 */
export const blocksGutterSx = {
  '--Blocks-gutter': { xs: '0.5rem', md: '0.75rem' },
  paddingInline: 'var(--Blocks-gutter)',
} as const;

/**
 * For a box that scrolls or clips between a host and its surfaces: it reaches the host's edges and pads again, so that
 * a surface pulls back inside it, and is not cut by it.
 */
export const blocksReachSx = {
  marginInline: 'calc(-1 * var(--Blocks-gutter, 0px))',
  paddingInline: 'var(--Blocks-gutter, 0px)',
  maxWidth: 'calc(100% + 2 * var(--Blocks-gutter, 0px))',
} as const;


/**
 * This style is reused by all the Fragments (BlocksRenderer being the Text one),
 * contained within a singe Grid (1fr) in the Message component.
 */
export const BlocksContainer = styled(Box, { name: 'BlocksContainer' })({
  // the parent is a Grid, and this takes up to the Grid's width
  // - maxWidth: '100%' makes sure we don't x-scroll the whole chat window
  // - width: '100%' would also maximize the fragment width to the containing grid even if smaller
  // NOTE 1: we choose just `maxWidth` to allow the grid to place this towards the start/end of the message
  // however see `ContentPartTextEdit` where we set the width to 100% as we need a large editor
  // NOTE 2: after seeing html/code fragments smaller than the text fragments before them, we're back
  // to using width: 100% to make sure the fragments are all the same width (we lose the alignment unfortunately)
  // NOTE 3: the body is one grid now and blocks hug one by one (`justify-items`), so back to maxWidth: a block
  // stretches when the grid stretches, and hugs its own content otherwise
  // NOTE 4: the width is the host's, gutters included: this scrolls, so it reaches the host's edges and pads again
  ...blocksReachSx,

  // enables children's x-scrollbars (clips to the Fragment, so sub-parts will stay within this)
  overflowX: 'auto',

  // text style
  ...blocksTextStyleSx,
});

/**
 * Use this TextArea for block-like looks while editing.
 */
export const BlocksTextarea = styled(Textarea, { name: 'BlocksTextarea' })({
  // very important: back to a 100% width - the parent is a Grid - see why we need this in BlocksContainer
  // edge to edge: pulls back over the host's gutter, as the 'agi-blocks-bleed' surfaces do
  marginInline: 'calc(-1 * var(--Blocks-gutter, 0px))',
  width: 'calc(100% + 2 * var(--Blocks-gutter, 0px))',

  // just shrink padding tiny bit
  paddingBlock: '0.25rem',
  // marginBlock: '-0.25rem',

  // make the editing stand out a bit more
  boxShadow: 'inset 1px 0px 3px -2px var(--joy-palette-warning-softColor)',
  outline: '1px solid',
  outlineColor: 'var(--joy-palette-warning-solidBg)',

  // text style
  ...blocksTextStyleSx,
});
