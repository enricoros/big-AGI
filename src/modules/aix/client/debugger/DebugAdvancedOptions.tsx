import * as React from 'react';

import { FormControl, FormHelperText, Switch, Typography } from '@mui/joy';

import { useAixUnlockRefresh } from '../aix.client.throttle';
import { toggleAixDebuggerNoStreaming, useAixClientDebuggerStore } from './memstore-aix-client-debugger';


export function DebugAdvancedOptions() {

  // external state
  const aixNoStreaming = useAixClientDebuggerStore(state => state.aixNoStreaming);
  const { available: unlockRefreshAvailable, unlockRefresh, setUnlockRefresh } = useAixUnlockRefresh();

  return <>

    <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
      <div>
        <Typography level='title-sm'>
          Disable Streaming
        </Typography>
        <FormHelperText sx={{ mt: 0 }}>
          Force all AI requests to not stream
        </FormHelperText>
      </div>
      <Switch
        color={aixNoStreaming ? 'warning' : undefined}
        checked={aixNoStreaming}
        onChange={toggleAixDebuggerNoStreaming}
        endDecorator={aixNoStreaming ? 'On' : 'Off'}
        slotProps={{ endDecorator: { sx: { minWidth: 26 } } }}
      />
    </FormControl>

    {/* Unlock Refresh: only on the builds that have it (aix.client.throttle.ts) */}
    {unlockRefreshAvailable && <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
      <div>
        <Typography level='title-sm'>
          Unlock Refresh
        </Typography>
        <FormHelperText sx={{ mt: 0 }}>
          Draw every token in Chats and Beams - high CPU use, may stutter
        </FormHelperText>
      </div>
      <Switch
        color={unlockRefresh ? 'warning' : undefined}
        checked={unlockRefresh}
        onChange={event => setUnlockRefresh(event.target.checked)}
        endDecorator={unlockRefresh ? 'On' : 'Off'}
        slotProps={{ endDecorator: { sx: { minWidth: 26 } } }}
      />
    </FormControl>}

  </>;
}
