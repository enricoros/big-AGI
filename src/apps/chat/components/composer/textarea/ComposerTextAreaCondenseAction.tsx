import * as React from 'react';

import { Box, Button } from '@mui/joy';
import CompressIcon from '@mui/icons-material/Compress';
import UndoIcon from '@mui/icons-material/Undo';

import { condenseTextFromTextOrThrow } from '~/modules/aifn/condense/condenseTextFromText';
import { isCondensableText } from '~/modules/aifn/condense/condense.helpers';


/**
 * Desktop composer action: rewrites the draft in fewer tokens, replacing it in place.
 * The pre-condense text is kept so a single click restores it (until the user edits the draft).
 */
export function ComposerTextAreaCondenseAction(props: {
  composerText: string,
  onReplaceText: (text: string) => void,
}) {

  // state
  const [isCondensing, setIsCondensing] = React.useState(false);
  const [undo, setUndo] = React.useState<{ original: string, condensed: string } | null>(null);

  const { composerText, onReplaceText } = props;

  // the undo is only valid while the draft is exactly what we produced
  const canUndo = !!undo && composerText === undo.condensed;
  const canCondense = isCondensableText(composerText);

  const handleCondense = React.useCallback(async () => {
    if (isCondensing || !isCondensableText(composerText)) return;
    setIsCondensing(true);
    const condensed = await condenseTextFromTextOrThrow(composerText, 'DEV')
      .catch(console.error);
    if (condensed && condensed !== composerText) {
      setUndo({ original: composerText, condensed });
      onReplaceText(condensed);
    }
    setIsCondensing(false);
  }, [composerText, isCondensing, onReplaceText]);

  const handleUndo = React.useCallback(() => {
    if (!undo) return;
    onReplaceText(undo.original);
    setUndo(null);
  }, [onReplaceText, undo]);

  if (!canCondense && !canUndo) return null;

  return (
    <Box sx={{ display: 'flex', gap: 0.5, ml: 'auto', mx: 0.625 }}>
      {canUndo ? (
        <Button size='sm' variant='soft' color='neutral' endDecorator={<UndoIcon sx={{ fontSize: '18px' }} />} onClick={handleUndo}>
          Undo condense
        </Button>
      ) : (
        <Button size='sm' variant='soft' color='neutral' loading={isCondensing} loadingPosition='end' endDecorator={<CompressIcon sx={{ fontSize: '18px' }} />} onClick={handleCondense}>
          {isCondensing ? 'Condensing...' : 'Condense'}
        </Button>
      )}
    </Box>
  );
}
