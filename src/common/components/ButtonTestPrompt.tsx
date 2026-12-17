import * as React from 'react';

import { IconButton, Textarea } from '@mui/joy';

import { themeZIndexOverMobileDrawer } from '~/common/app.theme';

import { CloseablePopup } from './CloseablePopup';
import { PhSlidersHorizontalIcon } from './icons/phosphor/PhSlidersHorizontalIcon';
import { TooltipOutlined } from './TooltipOutlined';


const _styles = {
  popup: {
    p: 1.5,
    display: 'flex',
    flexDirection: 'column',
    gap: 1.5,
  },
} as const;


/**
 * Sliders button that opens an editor for the text an engine test sends; sits next to the button that runs the test.
 * The caller holds the text, and falls back to `defaultPrompt` when it is blank.
 */
export function ButtonTestPrompt(props: {
  title: string;
  defaultPrompt: string; // shown as the placeholder
  prompt: string;
  onPromptChange: (prompt: string) => void;
  disabled?: boolean;
}) {

  // state
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);

  return <>

    <TooltipOutlined title={props.title}>
      <IconButton size='sm' aria-label={props.title} variant={anchor ? 'soft' : 'plain'} disabled={props.disabled} onClick={event => setAnchor(anchor ? null : event.currentTarget)}>
        <PhSlidersHorizontalIcon />
      </IconButton>
    </TooltipOutlined>

    <CloseablePopup
      anchorEl={anchor}
      onClose={() => setAnchor(null)}
      placement='top-end'
      minWidth={320}
      maxWidth={400}
      zIndex={themeZIndexOverMobileDrawer}
      sx={_styles.popup}
    >
      <Textarea
        minRows={3}
        maxRows={8}
        placeholder={props.defaultPrompt}
        value={props.prompt}
        onChange={event => props.onPromptChange(event.target.value)}
      />
    </CloseablePopup>

  </>;
}
