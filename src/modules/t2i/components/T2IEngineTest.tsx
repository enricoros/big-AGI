/**
 * Engine test: one image with the engine's own settings, through its own route (direct or server), shown inline and
 * not saved - so what a setting changes shows in the next test. The sliders hold the prompt.
 *
 * A test lives in the query cache under what it sends: the engine, its credentials and the resolved requests - so
 * Auto and a pick of what Auto uses are one test. A started one is never cancelled - the image is paid for either
 * way - so changing a setting leaves it running, and going back to that setup shows it still testing, then its
 * image: two models compare by switching between them.
 */

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';

import { Alert, Box, Button, IconButton, Textarea, Typography } from '@mui/joy';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import WarningRoundedIcon from '@mui/icons-material/WarningRounded';

import { CloseablePopup } from '~/common/components/CloseablePopup';
import { PhSlidersHorizontalIcon } from '~/common/components/icons/phosphor/PhSlidersHorizontalIcon';
import { TooltipOutlined } from '~/common/components/TooltipOutlined';
import { ViewImageRefPartModal } from '~/common/components/modals/ViewImageRefPartModal';
import { frontendHashString } from '~/common/util/textUtils';
import { themeZIndexOverMobileDrawer } from '~/common/app.theme';

import type { DT2IEngineAny } from '../t2i.types';
import { t2iImageGenerateForEngine, t2iImageGenerateRequests } from '../t2i.client.imageGenerate';
import { t2iEngineGeneratorName } from '../vendors/vendors.registry';


// close to the release images: a capybara in a material, black sunglasses, minimal backdrop, close-up, bokeh
const _DEFAULT_PROMPT = 'A capybara sculpted entirely from bright lime cotton candy (#d5ec31), wearing black sunglasses, sitting on a clean white studio floor with soft geometric shadows. Minimalist, close-up product photography, soft bokeh.';

type _TestImage = { dataUrl: string, mimeType: string, width: number, height: number, painter: string, seconds: number };

type _TestResult =
  | { outcome: 'image' } & _TestImage
  | { outcome: 'error', errorText: string };

// a result is dropped this long after its setup was last on screen
const _RESULT_KEPT_MS = 5 * 60 * 1000;

export function useT2IEngineTest(engine: DT2IEngineAny) {

  const [prompt, setPrompt] = React.useState(_DEFAULT_PROMPT);
  const testPrompt = prompt.trim() || _DEFAULT_PROMPT;

  const { credentials } = engine;
  const { data, error, isError, isFetching: running, refetch } = useQuery({
    enabled: false, // runs on Test only
    // what the test sends; no secret in a key (keys show up in warnings and dev tools): an own API key enters as a hash
    queryKey: ['t2i-engine-test', engine.engineId, credentials.type === 'api-key' ? [credentials.apiHost, frontendHashString(credentials.apiKey)] : credentials.serviceId, t2iImageGenerateRequests(engine, testPrompt, [], 1).requests],
    // the query's signal is left alone on purpose: a query that reads it is cancelled once nothing shows it
    queryFn: async (): Promise<_TestImage> => {
      const startedAt = Date.now();
      const [image] = await t2iImageGenerateForEngine(engine, testPrompt, [], 1, { t2iContextName: 'settings-engine-test' });
      if (!image) throw new Error('No image returned');
      return { dataUrl: `data:${image.mimeType};base64,${image.base64Data}`, mimeType: image.mimeType, width: image.width, height: image.height, painter: t2iEngineGeneratorName(engine), seconds: (Date.now() - startedAt) / 1000 };
    },
    gcTime: _RESULT_KEPT_MS,
    staleTime: Infinity,
  });

  // the last run of this setup: nothing while it runs, an error over an older image
  const result = React.useMemo((): _TestResult | null =>
      running ? null
        : isError ? { outcome: 'error', errorText: error?.message || 'Image generation failed' }
          : data ? { outcome: 'image', ...data }
            : null,
    [data, error, isError, running]);

  const run = React.useCallback(() => void refetch(), [refetch]);

  return { prompt, setPrompt, running, result, run };
}


export function T2IEngineTestButtons({ test, disabled }: {
  test: ReturnType<typeof useT2IEngineTest>;
  disabled: boolean;
}) {

  const [settingsAnchor, setSettingsAnchor] = React.useState<HTMLElement | null>(null);

  const isError = test.result?.outcome === 'error';

  return <>

    <TooltipOutlined title='Test prompt'>
      <IconButton size='sm' variant={settingsAnchor ? 'soft' : 'plain'} disabled={disabled} onClick={event => setSettingsAnchor(settingsAnchor ? null : event.currentTarget)}>
        <PhSlidersHorizontalIcon />
      </IconButton>
    </TooltipOutlined>

    <Button
      size='sm'
      variant={test.running ? 'soft' : 'outlined'}
      color={test.running ? 'primary' : isError ? 'danger' : 'neutral'}
      disabled={disabled}
      loading={test.running} // no stop: see the file header
      loadingPosition='start'
      startDecorator={<PlayArrowRoundedIcon />}
      onClick={test.run}
      sx={_styles.button}
    >
      {test.running ? 'Testing...' : isError ? 'Retry' : 'Test'}
    </Button>

    <CloseablePopup
      anchorEl={settingsAnchor}
      onClose={() => setSettingsAnchor(null)}
      placement='top-end'
      minWidth={320}
      maxWidth={400}
      zIndex={themeZIndexOverMobileDrawer}
      sx={_styles.settings}
    >
      <Textarea
        minRows={3}
        maxRows={8}
        placeholder={_DEFAULT_PROMPT}
        value={test.prompt}
        onChange={event => test.setPrompt(event.target.value)}
      />
    </CloseablePopup>

  </>;
}


/** The result as an embossed alert, colored by verdict as the Voice tests are; the image opens in the image viewer. */
export function T2IEngineTestResult({ result }: { result: _TestResult }) {

  // state
  const [viewing, setViewing] = React.useState(false);

  const color = result.outcome === 'error' ? 'danger' : 'success';
  return <>

    <Alert
      color={color}
      startDecorator={color === 'success' ? <CheckRoundedIcon /> : <WarningRoundedIcon />}
      sx={{
        ..._styles.alert,
        borderColor: `${color}.outlinedBorder`,
        boxShadow: `inset 1px 1px 4px -3px var(--joy-palette-${color}-solidHoverBg)`,
      }}
    >
      {result.outcome === 'error' ? (
        <Box sx={_styles.errorText}>{result.errorText}</Box>
      ) : (
        <Box sx={_styles.result}>
          <div>
            <Box component='span' sx={_styles.verdict}>Passed</Box>
            <Box component='span' sx={_styles.detail}>{result.seconds.toFixed(1)} s</Box>
            <Box component='span' sx={_styles.detail}>{result.painter}</Box>
            <Typography level='body-sm' sx={_styles.facts}>
              {result.width} x {result.height} {result.mimeType.replace('image/', '')}
            </Typography>
          </div>
          <Box component='img' src={result.dataUrl} alt='Test image' onClick={() => setViewing(true)} sx={_styles.thumbnail} />
        </Box>
      )}
    </Alert>

    {viewing && result.outcome === 'image' && (
      <ViewImageRefPartModal
        imageRefPart={{ pt: 'image_ref', dataRef: { reftype: 'url', url: result.dataUrl }, altText: `Test image - ${result.painter}`, width: result.width, height: result.height }}
        onClose={() => setViewing(false)}
      />
    )}

  </>;
}


const _styles = {
  button: {
    minWidth: 120,
  },
  settings: {
    p: 1.5,
    display: 'flex',
    flexDirection: 'column',
    gap: 1.5,
  },
  alert: {
    alignItems: 'flex-start', // icon on the first line
    border: '1px solid',
  },
  errorText: {
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  result: {
    flex: 1,
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 1.5,
  },
  verdict: {
    fontWeight: 'md',
  },
  detail: {
    ml: 1.5,
    opacity: 0.75,
  },
  facts: {
    mt: 0.5,
    color: 'text.secondary',
  },
  thumbnail: {
    width: 80,
    height: 80,
    objectFit: 'cover',
    borderRadius: 'sm',
    boxShadow: 'sm',
    cursor: 'zoom-in',
  },
} as const;
