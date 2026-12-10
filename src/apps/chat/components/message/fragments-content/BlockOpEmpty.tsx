import * as React from 'react';

import type { SxProps } from '@mui/joy/styles/types';
import { Box, Chip } from '@mui/joy';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';

import { ScaledTextBlockRenderer } from '~/modules/blocks/ScaledTextBlockRenderer';

import type { ContentScaling } from '~/common/app.theme';
import { ConfirmationModal } from '~/common/components/modals/ConfirmationModal';
import { useOverlayComponents } from '~/common/layout/overlays/useOverlayComponents';


const containerSx: SxProps = {
  // inset at the start only: the text keeps its gutter inside the pill, and the pill runs to the end edge
  paddingInlineStart: 'var(--Blocks-gutter, 0px)',
  marginInlineEnd: 'calc(-1 * var(--Blocks-gutter, 0px))',
  backgroundColor: 'neutral.softBg',
  borderRadius: 'lg',

  // layout
  display: 'flex',
  alignItems: 'center',
  gap: 1,
};

const chipSx: SxProps = {
  px: 2,
};


export function BlockOpEmpty(props: {
  text: string,
  contentScaling: ContentScaling,
  onDelete?: () => void,
}) {

  // state
  const { showPromisedOverlay } = useOverlayComponents();

  // derived state
  const { onDelete } = props;

  const handleConfirmDelete = React.useCallback(async () => {
    if (onDelete && await showPromisedOverlay('chat-message-delete-confirmation', { rejectWithValue: false }, ({ onResolve, onUserReject }) =>
      <ConfirmationModal
        open onClose={onUserReject} onPositive={() => onResolve(true)}
        confirmationText='Permanently delete this message? This cannot be undone.'
        positiveActionText='Delete'
        title='Delete Message'
      />,
    )) onDelete();
  }, [onDelete, showPromisedOverlay]);

  return (
    <Box sx={containerSx}>

      <ScaledTextBlockRenderer
        text={props.text}
        contentScaling={props.contentScaling}
        textRenderVariant='text'
        showAsItalic
      />

      {!!props.onDelete && (
        <Chip
          color='neutral'
          variant='outlined'
          size={props.contentScaling === 'md' ? 'lg' : 'md'}
          onClick={handleConfirmDelete}
          sx={chipSx}
          startDecorator={<DeleteForeverIcon />}
        >
          Delete
        </Chip>
      )}

    </Box>
  );
}
