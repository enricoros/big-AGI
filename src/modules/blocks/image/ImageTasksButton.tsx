import * as React from 'react';

import { Dropdown, Menu, MenuButton, MenuItem } from '@mui/joy';
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh';

import type { T2IImageTask } from '~/modules/t2i/t2i.types';
import { t2iImageTaskContentFragment, useT2IImageTasks } from '~/modules/t2i/t2i.client';

import type { DMessageContentFragment } from '~/common/stores/chat/chat.fragments';
import type { DBlobAssetId, DBlobDBScopeId } from '~/common/stores/blob/dblobs-portability';
import { addSnackbar } from '~/common/components/snackbar/useSnackbarsStore';
import { optimaOpenPreferences } from '~/common/layout/optima/useOptima';


/**
 * The tasks the image engines offer for a stored image (e.g. upscale it): each makes a new image, handed over as a
 * fragment. Without an engine that takes tasks, the menu is the way to one: the image settings. Renders nothing when
 * the engines offer no task for this image. A running task ends with this component: unmounting aborts it.
 */
export function ImageTasksButton(props: {
  dblobAssetId: DBlobAssetId,
  imageWidth?: number,
  imageHeight?: number,
  imageBytes?: number,
  scopeId: DBlobDBScopeId, // where the new image is stored
  onNewImage: (newFragment: DMessageContentFragment) => void,
}) {

  // state
  const [running, setRunning] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);

  // external state
  const imageTasks = useT2IImageTasks(props.imageWidth, props.imageHeight, props.imageBytes);

  // unmount (the viewer closes): abort, so nothing is stored or handed over once this is gone
  React.useEffect(() => () => abortRef.current?.abort(), []);

  const { dblobAssetId, scopeId, onNewImage } = props;
  const engineId = imageTasks?.engineId;

  const handleTask = React.useCallback(async (imageTask: T2IImageTask) => {
    if (!engineId) return;
    const { signal } = abortRef.current = new AbortController();
    setRunning(true);
    try {
      const newFragment = await t2iImageTaskContentFragment(engineId, imageTask, dblobAssetId, scopeId, signal);
      if (!signal.aborted) onNewImage(newFragment);
    } catch (error: any) {
      if (!signal.aborted) addSnackbar({ key: 'image-task-issue', message: `${imageTask.label}: ${error?.message || 'unknown error'}`, type: 'issue' });
    } finally {
      if (!signal.aborted) setRunning(false);
    }
  }, [dblobAssetId, engineId, onNewImage, scopeId]);

  if (!imageTasks) return null;

  return (
    <Dropdown>
      <MenuButton variant='soft' color='neutral' loading={running} loadingPosition='start' startDecorator={<AutoFixHighIcon />}>
        Enhance
      </MenuButton>
      <Menu placement='top-start' sx={{ zIndex: 'var(--joy-zIndex-modal)' /* the button lives in a modal: its menu has to show over it */ }}>
        {imageTasks.engineId === null ? (
          <MenuItem onClick={() => optimaOpenPreferences('draw')}>
            Add a {imageTasks.vendorNames.join(' or ')} engine
          </MenuItem>
        ) : imageTasks.tasks.map(imageTask => (
          <MenuItem key={imageTask.label} onClick={() => handleTask(imageTask)}>
            {imageTask.label}
          </MenuItem>
        ))}
      </Menu>
    </Dropdown>
  );
}
