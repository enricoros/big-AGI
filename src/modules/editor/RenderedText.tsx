/**
 * Text drawn the way the chat draws a message, through its block renderer: the Reading mode, and the blocks of Live
 * preview. Code, tables and diagrams look as they do in chat. The text has no gutter of its own: it starts at the
 * host's inset, where the source does.
 */
import * as React from 'react';

import { AutoBlocksRenderer } from '~/modules/blocks/AutoBlocksRenderer';

import type { ContentScaling } from '~/common/app.theme';
import { useIsMobile } from '~/common/components/useMatchMedia';

import type { TextEditorProps } from './editor.types';


export const RenderedText = React.memo(function RenderedText(props: {
  text: string;
  language: TextEditorProps['language'];
  contentScaling: ContentScaling;
}) {
  const isMobile = useIsMobile();
  return (
    <AutoBlocksRenderer
      text={props.text}
      fromRole='assistant' // the whole text, as an answer is drawn: no collapsing, no typed-text flavor
      contentScaling={props.contentScaling}
      fitScreen={isMobile}
      isMobile={isMobile}
      codeRenderVariant='outlined'
      textRenderVariant={props.language === 'markdown' ? 'markdown' : 'text'}
    />
  );
});
