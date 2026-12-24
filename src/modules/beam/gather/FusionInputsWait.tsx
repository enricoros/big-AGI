import * as React from 'react';

import { Alert, Box, Button, CircularProgress, Typography } from '@mui/joy';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';

import type { BeamStoreApi } from '../store-beam.hooks';
import { GATHER_COLOR } from '../beam.config';
import type { GatherInputsWait } from './beam.gather.inputs';
import { useGatherInputs } from './useGatherInputs';


/**
 * Shown while a merge waits for the replies still generating, and gone by itself once they are in.
 * Not waiting is 'Merge now' here; giving up is the Stop in the card header.
 */
export function FusionInputsWait(props: {
  beamStore: BeamStoreApi,
  inputsWait: GatherInputsWait,
}) {

  // external state
  const { pendingCount, readyCount } = useGatherInputs(props.beamStore, ({ pendingCount, ready }) => ({ pendingCount, readyCount: ready.length }));

  const canMergeNow = readyCount >= 2;

  return (
    <Alert variant='outlined' sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
      {/*<CircularProgress size='sm' sx={{ '--CircularProgress-size': '16px', '--CircularProgress-trackThickness': '2px' }} />*/}
      <Typography level='body-sm' sx={{ flex: 1 }}>
        Waiting for {pendingCount === 1 ? '1 more response' : `${pendingCount} responses`} ...
      </Typography>
      <Box sx={{ display: 'grid', gap: 0.5 }}>
        <Button color={GATHER_COLOR} disabled={!canMergeNow} onClick={props.inputsWait.mergeNow} endDecorator={<PlayArrowRoundedIcon />}>
          Proceed with just {readyCount}
        </Button>
        {!canMergeNow && <Typography level='body-xs' sx={{ textAlign: 'center' }}>
          (need at least 2)
        </Typography>}
      </Box>
    </Alert>
  );
}
