import * as React from 'react';
import { useShallow } from 'zustand/react/shallow';

import { Alert, Box, Button } from '@mui/joy';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import TelegramIcon from '@mui/icons-material/Telegram';

import { ShortcutKey, useGlobalShortcuts } from '~/common/components/shortcuts/useGlobalShortcuts';
import { animationEnterScaleUp } from '~/common/util/animUtils';
import { applyAIBlockStripToFragments } from '~/common/stores/chat/apply/history.apply.ai-block-policies';
import { copyToClipboard } from '~/common/util/clipboardUtils';
import { messageFragmentsReduceText } from '~/common/stores/chat/chat.message';
import { useUICounter } from '~/common/stores/store-ui';

import { BeamExplainer } from './BeamExplainer';
import { BeamFusionGrid } from './gather/BeamFusionGrid';
import { BeamGatherPane } from './gather/BeamGatherPane';
import { BeamRayGrid } from './scatter/BeamRayGrid';
import { RenderDecayZone } from '~/common/render-decay/RenderDecayZone';
import { BeamScatterInput } from './scatter/BeamScatterInput';
import { BeamScatterPane } from './scatter/BeamScatterPane';
import { BeamStoreApi, useBeamStore } from './store-beam.hooks';
import { gatherInputsFromRays } from './gather/beam.gather.inputs';
import { useGatherInputs } from './gather/useGatherInputs';
import { getBeamGatherSkip, useModuleBeamStore } from './store-module-beam';


export function BeamView(props: {
  beamStore: BeamStoreApi,
  isFocused: boolean,
  isMobile: boolean,
  showExplainer?: boolean,
  // sx?: SxProps,
}) {

  // state
  const [hasAutoMerged, setHasAutoMerged] = React.useState(false);

  // external state
  const { novel: explainerUnseen, touch: explainerCompleted, forget: explainerShow } = useUICounter('beam-wizard');
  const { cardAdd, gatherAutoStartAfterScatter } = useModuleBeamStore(useShallow(state => ({
    cardAdd: state.cardAdd,
    gatherAutoStartAfterScatter: state.gatherAutoStartAfterScatter,
  })));
  const { canMerge, usableCount } = useGatherInputs(props.beamStore, ({ ready, pendingCount, nextCount }) => ({
    canMerge: nextCount >= 2,
    usableCount: pendingCount ? 0 : ready.length, // what Use and Copy take, once every Beam ended
  }));
  const {
    /* root */ inputHistoryReplaceMessageFragments,
    /* scatter */ setRayCount, startScatteringAll, stopScatteringAll,
  } = props.beamStore.getState();
  const {
    /* root */ inputHistory, inputIssues, inputReady,
    /* scatter */ hadImportedRays, isScattering, raysReady,
    /* gather (composite) */ canGather,
  } = useBeamStore(props.beamStore, useShallow(state => ({
    // input
    inputHistory: state.inputHistory,
    inputIssues: state.inputIssues,
    inputReady: state.inputReady,
    // scatter
    hadImportedRays: state.hadImportedRays,
    isScattering: state.isScattering,
    raysReady: state.raysReady,
    // gather (composite)
    canGather: canMerge && state.currentFactoryId !== null && state.currentGatherLlmId !== null,
  })));
  // the following are independent because of useShallow, which would break in the above call
  const rayIds = useBeamStore(props.beamStore, useShallow(state => state.rays.map(ray => ray.rayId)));
  const fusionIds = useBeamStore(props.beamStore, useShallow(state => state.fusions.map(fusion => fusion.fusionId)));

  // derived state
  const raysCount = rayIds.length;


  // handlers

  const handleRaySetCount = React.useCallback((n: number) => setRayCount(n), [setRayCount]);

  const handleRayIncreaseCount = React.useCallback(() => setRayCount(raysCount + 1), [setRayCount, raysCount]);

  const handleRaysOperation = React.useCallback((operation: 'copy' | 'use') => {
    const { rays: boardRays, onSuccessCallback } = props.beamStore.getState();
    const { ready: rays } = gatherInputsFromRays(boardRays, getBeamGatherSkip()); // the same replies a merge would take

    // Use Ray[]: cross-stitching multiple rays' (potentially different-model) reasoning contexts is incoherent - #1112
    const isMultiRay = rays.length > 1;
    const allFragments = rays.flatMap(ray => {
      const fragments = ray.message.fragments;
      return isMultiRay ? applyAIBlockStripToFragments(fragments, { dropReasoningContinuity: true }) : fragments;
    });

    if (allFragments.length) {
      switch (operation) {
        case 'copy':
          const combinedText = messageFragmentsReduceText(allFragments, '\n\n\n---\n\n\n');
          copyToClipboard(combinedText, 'All Beams');
          break;
        case 'use':
          // named generator: a replaced message must not keep its former model and metrics
          onSuccessCallback?.({ fragments: allFragments, generator: { mgt: 'named', name: rays.length > 1 ? `${rays.length} Beams` : 'Beam' } });
          break;
      }
    }
  }, [props.beamStore]);

  const handleScatterStart = React.useCallback((restart: boolean) => {
    setHasAutoMerged(false);
    startScatteringAll(restart);
  }, [startScatteringAll]);

  const handleScatterStop = React.useCallback(() => {
    setHasAutoMerged(true); // a manual stop never starts a merge
    stopScatteringAll();
  }, [stopScatteringAll]);


  const handleCreateFusion = React.useCallback(() => {
    // while replies are still generating, a started merge waits for them on its own card
    props.beamStore.getState().createFusion();
  }, [props.beamStore]);


  // auto-merge
  const shallAutoMerge = gatherAutoStartAfterScatter && canGather && !isScattering && !hasAutoMerged;
  React.useEffect(() => {
    if (shallAutoMerge) {
      setHasAutoMerged(true);
      handleCreateFusion();
    }
  }, [handleCreateFusion, shallAutoMerge]);


  // runnning

  // [effect] pre-populate a default number of rays
  // const bootup = raysCount < SCATTER_RAY_DEF;
  // React.useEffect(() => {
  //   bootup && handleRaySetCount(SCATTER_RAY_DEF);
  // }, [bootup, handleRaySetCount]);


  // intercept ctrl+enter and esc
  useGlobalShortcuts('BeamView', React.useMemo(() => !props.isFocused ? [] : [
    { key: ShortcutKey.Enter, ctrl: true, action: () => handleScatterStart(false), disabled: isScattering, level: 1 },
    ...(isScattering ? [{ key: ShortcutKey.Esc, action: handleScatterStop, level: 10 + 1 /* becasuse > ChatBarAltBeam */ }] : []),
  ], [handleScatterStart, handleScatterStop, isScattering, props.isFocused]));


  // Explainer, if unseen
  if (props.showExplainer && explainerUnseen)
    return <BeamExplainer onWizardComplete={explainerCompleted} />;

  return <>

    <Box role='beam-list' sx={{
      // scroller fill
      minHeight: '100%',
      // ...props.sx,

      // enter animation
      // NOTE: disabled: off-putting/confusing when the beam content is large - things won't combine nicely
      // animation: `${animationEnterScaleUp} 5s cubic-bezier(.17,.84,.44,1)`,

      // config
      '--Pad': { xs: '1rem', md: '1.5rem' },
      '--Pad_2': 'calc(var(--Pad) / 2)',

      // layout
      display: 'flex',
      flexDirection: 'column',
      gap: 'var(--Pad)',
    }}>

      {/* Config Issues */}
      {!!inputIssues && <Alert>{inputIssues}</Alert>}


      {/* User Message */}
      <BeamScatterInput
        isMobile={props.isMobile}
        history={inputHistory}
        onMessageFragmentsReplace={inputHistoryReplaceMessageFragments}
      />

      {/* Scatter Controls */}
      <BeamScatterPane
        beamStore={props.beamStore}
        isMobile={props.isMobile}
        rayCount={raysCount}
        setRayCount={handleRaySetCount}
        showRayAdd={!cardAdd}
        startEnabled={inputReady}
        startBusy={isScattering}
        startRestart={!props.isMobile && raysReady >= 1 && raysReady < raysCount && !isScattering}
        onStart={handleScatterStart}
        onStop={handleScatterStop}
        onExplainerShow={explainerShow}
      />


      {/* Rays Grid - BeamRay[] > <ChatMessage /> - one render decay zone */}
      <RenderDecayZone><BeamRayGrid
        beamStore={props.beamStore}
        isMobile={props.isMobile}
        rayIds={rayIds}
        showRayAdd={cardAdd}
        hadImportedRays={hadImportedRays}
        onIncreaseRayCount={handleRayIncreaseCount}
        // linkedLlmId={currentGatherLlmId}
      /></RenderDecayZone>

      {/* Rays Action Bar (2+ ready beams) - sibling of the grid (NOT a grid child); an in-grid spanning element with gridColumn:'1/-1' pins all auto-fit tracks open and leaves dead whitespace when raysCount < tracksCount. Fixes #1073. */}
      {(!isScattering && usableCount >= 2) && (
        <Box sx={{ display: 'flex', justifyContent: 'center', gap: 2, mx: 'var(--Pad)' }}>
          <Button size='sm' variant='outlined' color='neutral' onClick={() => handleRaysOperation('copy')} endDecorator={<ContentCopyIcon sx={{ fontSize: 'md' }} />} sx={{
            backgroundColor: 'background.surface',
            '&:hover': { backgroundColor: 'background.popup' },
          }}>
            Copy {usableCount}
          </Button>
          <Button size='sm' variant='outlined' color='success' onClick={() => handleRaysOperation('use')} endDecorator={<TelegramIcon sx={{ fontSize: 'xl' }} />} sx={{
            justifyContent: 'space-between',
            backgroundColor: 'background.surface',
            '&:hover': { backgroundColor: 'background.popup' },
          }}>
            Use {usableCount < raysCount ? `${usableCount} of ${raysCount}` : usableCount === 2 ? 'both' : 'all ' + usableCount} beams
          </Button>
        </Box>
      )}


      {/* Gapper between Rays and Merge, without compromising the auto margin of the Ray Grid */}
      <Box />


      {/* Gather Controls */}
      <BeamGatherPane
        beamStore={props.beamStore}
        canGather={canGather}
        isMobile={props.isMobile}
        // onAddFusion={handleCreateFusion}
        raysCount={raysCount}
      />

      {/* Fusion Grid - Fusion[] > <ChatMessage /> - one render decay zone for the merges */}
      <RenderDecayZone><BeamFusionGrid
        beamStore={props.beamStore}
        canGather={canGather}
        fusionIds={fusionIds}
        isMobile={props.isMobile}
        onAddFusion={handleCreateFusion}
        raysCount={raysCount}
      /></RenderDecayZone>

    </Box>


  </>;
}


/* Commented code with a callout box to explain the first message
  <Box>
    <CalloutTopRightIcon sx={{ color: 'primary.solidBg', fontSize: '2.53rem', rotate: '-10deg' }} />
    <Chip
      color='primary'
      variant='solid'
      endDecorator={<ChipDelete onClick={() => alert('aa')} />}
      sx={{
        mx: -2,
        py: 1,
        px: 2,
      }}
    >
      Last message in the conversation
    </Chip>
  </Box>
*/