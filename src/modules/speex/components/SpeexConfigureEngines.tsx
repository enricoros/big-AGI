/**
 * SpeexConfigureEngines - Speech generation engine selection and configuration.
 *
 * Select-driven layout mirroring ASRxConfigureEngines: the Select doubles as
 * "active engine" and "configuration focus" - picking an engine switches both.
 * Below the Select, the per-engine configuration panel (voice parameters +
 * service access expanders) for the selected engine.
 */

import * as React from 'react';

import { Box, Divider, IconButton, ListItemDecorator, MenuItem, Option, Select, Typography } from '@mui/joy';
// import AutoModeIcon from '@mui/icons-material/AutoMode';
import KeyIcon from '@mui/icons-material/Key';
import LinkIcon from '@mui/icons-material/Link';
import RecordVoiceOverRoundedIcon from '@mui/icons-material/RecordVoiceOverRounded';

import { ButtonServiceAdd } from '~/common/components/ButtonServiceAdd';
import { CloseablePopup } from '~/common/components/CloseablePopup';
import { ConfirmIconButton } from '~/common/components/ConfirmIconButton';
import { ElevenLabsIcon } from '~/common/components/icons/vendors/ElevenLabsIcon';
import { FormLabelStart } from '~/common/components/forms/FormLabelStart';
import { GeminiIcon } from '~/common/components/icons/vendors/GeminiIcon';
import { InworldIcon } from '~/common/components/icons/vendors/InworldIcon';
import { LocalAIIcon } from '~/common/components/icons/vendors/LocalAIIcon';
import { OpenAIIcon } from '~/common/components/icons/vendors/OpenAIIcon';
import { TooltipOutlined } from '~/common/components/TooltipOutlined';
import { themeZIndexOverMobileDrawer } from '~/common/app.theme';

import type { DSpeexEngineAny, DSpeexVendorType } from '../speex.types';
import { SpeexConfigureEngineFull } from './SpeexConfigureEngineFull';
import { SpeexSystemTest } from './SpeexSystemTest';
import { speexAreCredentialsValid, speexEngineShutdown, speexVendorShutdown, useSpeexEngines, useSpeexGlobalEngine, useSpeexStore } from '../store-module-speex';
import { speexShutdownNotice } from './SpeexEngineSelect';
import { PhRamble } from '~/common/components/icons/phosphor/PhRamble';
import { PhVoice } from '~/common/components/icons/phosphor/PhVoice';


const VENDOR_INFO: { [key in DSpeexVendorType]: { label: string; description: string; icon: React.ElementType; addable?: boolean } } = {
  elevenlabs: { label: 'ElevenLabs', description: 'Premium voices', icon: ElevenLabsIcon, addable: true },
  gemini: { label: 'Gemini', description: '2000+ voices', icon: GeminiIcon, addable: true },
  inworld: { label: 'Inworld', description: 'Expressive AI voices', icon: InworldIcon, addable: true },
  localai: { label: 'LocalAI', description: 'Self-hosted TTS', icon: LocalAIIcon, addable: true },
  openai: { label: 'OpenAI', description: 'Reliable', icon: OpenAIIcon, addable: true },
  webspeech: { label: 'System Voice', description: 'Browser built-in', icon: RecordVoiceOverRoundedIcon },
} as const;


const _styles = {
  row: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  selectGroup: {
    flex: { xs: 1, sm: 0 },
    display: 'flex',
    gap: 1,
    alignItems: 'center',
  },
  addMenu: {
    zIndex: themeZIndexOverMobileDrawer,
    minWidth: 220,
    '--List-padding': '0.75rem',
    borderRadius: 'xl',
    boxShadow: 'md',
  },
  addMenuItem: {
    py: 1,
    px: 1,
    borderRadius: 'md',
    minHeight: 56,
  },
  addMenuItemContent: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0.125,
  },
  addMenuItemName: {
    fontWeight: 600,
  },
  addMenuItemDescription: {
    fontWeight: 400,
  },
  optionRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 1,
    width: '100%',
  },
  selectValue: {
    display: 'flex',
    alignItems: 'center',
    gap: 1,
  },
  selectValueLabel: {
    fontWeight: 500,
  },
  selectValueSourceIcon: {
    ml: 0.5,
    fontSize: 16,
    color: 'text.tertiary',
  },
} as const;


// Source indicator icon (or null for "system" - no icon needed)
function _sourceIcon(engine: DSpeexEngineAny): React.ElementType | null {
  if (engine.isAutoLinked) return LinkIcon;
  if (engine.isAutoDetected) return null;
  return KeyIcon;
}


export function SpeexConfigureEngines(props: { isMobile: boolean }) {

  // state
  const [addMenuAnchor, setAddMenuAnchor] = React.useState<HTMLElement | null>(null);
  const [showSystemTest, setShowSystemTest] = React.useState(false);

  // external state - module
  const engines = useSpeexEngines();
  // const explicitEngineId = useSpeexStore(state => state.activeEngineId); // raw user pin, null = auto
  const activeEngine = useSpeexGlobalEngine(); // active selection, or priority-ranked fallback
  const activeEngineId = activeEngine?.engineId ?? null;


  // derived state
  const hasEngines = engines.length > 0;
  const warnInvalidConfig = !!activeEngine && !speexAreCredentialsValid(activeEngine.credentials);
  const activeShutdown = activeEngine ? speexEngineShutdown(activeEngine) : null;
  // const isPinned = !!explicitEngineId && engines.some(e => e.engineId === explicitEngineId);


  // handlers

  const handleSelectEngine = React.useCallback((_event: any, newValue: string | null) => {
    useSpeexStore.getState().setActiveEngineId(newValue);
  }, []);

  // const handleSetAuto = React.useCallback(() => {
  //   useSpeexStore.getState().setActiveEngineId(null);
  // }, []);

  const handleOpenAddMenu = React.useCallback((event: React.MouseEvent<HTMLElement>) => {
    setAddMenuAnchor(event.currentTarget);
  }, []);

  const handleCloseAddMenu = React.useCallback(() => {
    setAddMenuAnchor(null);
  }, []);

  const handleAddEngine = React.useCallback((vendorType: DSpeexVendorType) => {
    setAddMenuAnchor(null);
    const newEngineId = useSpeexStore.getState().createEngine(vendorType);
    useSpeexStore.getState().setActiveEngineId(newEngineId);
  }, []);

  const handleEngineUpdate = React.useCallback((updates: Partial<DSpeexEngineAny>) => {
    if (activeEngineId)
      useSpeexStore.getState().updateEngine(activeEngineId, updates);
  }, [activeEngineId]);

  const handleDeleteActive = React.useCallback(() => {
    if (!activeEngine || activeEngine.isAutoDetected || activeEngine.isAutoLinked) return;
    useSpeexStore.getState().deleteEngine(activeEngine.engineId);
  }, [activeEngine]);


  return <>

    <Divider inset='context' sx={{ mt: 0.5, mb: 1 }}>Voice Generation<PhVoice sx={{ fontSize: 'lg', ml: 1, color: 'text.tertiary' }} /></Divider>

    {/* Row: "Speech Generation" label  +  Select + Add dropdown */}
    <Box sx={_styles.row}>

      <Box onClick={event => event.shiftKey && setShowSystemTest(on => !on)}>
        <FormLabelStart
          title='Generation'
          description={
            !activeEngine ? 'Please add engine'
              : warnInvalidConfig ? 'Incomplete'
                : activeShutdown?.isPast ? 'Unavailable'
                  : 'Active Engine'
          }
          tooltip={
            !activeEngine ? 'Voice service required. Start by adding one with the "+" button.'
              : warnInvalidConfig ? 'Credentials are invalid or incomplete'
                : activeShutdown ? speexShutdownNotice(activeEngine.vendorType, activeShutdown).full
                  : undefined
          }
          tooltipWarning={true}
        />
      </Box>

      <Box sx={_styles.selectGroup}>

        {/* Delete - only shown for manually-added engines; keyed so switching engines disarms it */}
        {activeEngine && !activeEngine.isAutoLinked && !activeEngine.isAutoDetected && (
          <ConfirmIconButton key={activeEngine.engineId} tooltip={`Remove ${activeEngine.label}`} onConfirm={handleDeleteActive} />
        )}

        <Select
          placeholder='None'
          disabled={!hasEngines}
          value={activeEngineId}
          onChange={handleSelectEngine}
          color={warnInvalidConfig || activeShutdown?.isPast ? 'danger' : activeShutdown ? 'warning' : 'neutral'}
          // endDecorator={!hasEngines ? undefined :
          //   <TooltipOutlined title={isPinned ? 'Switch to Auto' : 'Currently in Auto'}>
          //     <IconButton color={isPinned ? 'primary' : undefined} variant={isPinned ? 'solid' : undefined} onClick={handleSetAuto}>
          //       <AutoModeIcon />
          //     </IconButton>
          //   </TooltipOutlined>}
          renderValue={(option) => {
            if (!option || Array.isArray(option)) return null;
            const engine = engines.find(e => e.engineId === option.value);
            if (!engine) return null;
            const { icon: VendorIcon } = VENDOR_INFO[engine.vendorType];
            const SourceIcon = _sourceIcon(engine);
            return (
              <Box sx={_styles.selectValue}>
                <VendorIcon fontSize='small' />
                <Box sx={_styles.selectValueLabel}>{engine.label}</Box>
                {SourceIcon && <SourceIcon sx={_styles.selectValueSourceIcon} />}
              </Box>
            );
          }}
          sx={{
            minWidth: 192,
            ...props.isMobile && { flex: 1 },
          }}
        >
          {engines.map(engine => {
            const { icon: VendorIcon } = VENDOR_INFO[engine.vendorType];
            const SourceIcon = _sourceIcon(engine);
            return (
              <Option key={engine.engineId} value={engine.engineId}>
                <Box sx={_styles.optionRow}>
                  <ListItemDecorator><VendorIcon /></ListItemDecorator>
                  {engine.label}
                  {SourceIcon && <SourceIcon sx={_styles.selectValueSourceIcon} />}
                </Box>
              </Option>
            );
          })}
        </Select>

        {/* Add */}
        <ButtonServiceAdd
          isMobile={props.isMobile}
          isEmpty={!hasEngines}
          emptyHint=''
          menuOpen={!!addMenuAnchor}
          onClick={handleOpenAddMenu}
        />

      </Box>

    </Box>

    {/* Vendor picker popup anchored to the Add button */}
    <CloseablePopup
      menu
      anchorEl={addMenuAnchor}
      onClose={handleCloseAddMenu}
      placement='bottom-end'
      zIndex={themeZIndexOverMobileDrawer}
      sx={_styles.addMenu}
    >
      {(Object.entries(VENDOR_INFO) as [DSpeexVendorType, typeof VENDOR_INFO[DSpeexVendorType]][])
        .filter(([, info]) => info.addable)
        .map(([vendorType, info]) => {
          const { icon: VendorIcon } = info;
          const shutdown = speexVendorShutdown(vendorType); // shown with the reason, and not addable once past
          return (
            <MenuItem key={vendorType} disabled={shutdown?.isPast} onClick={() => handleAddEngine(vendorType)} sx={_styles.addMenuItem}>
              <ListItemDecorator>
                <VendorIcon />
              </ListItemDecorator>
              <Box sx={_styles.addMenuItemContent}>
                <Typography level='title-md' sx={_styles.addMenuItemName}>{info.label}</Typography>
                <Typography level='body-sm' color={!shutdown ? undefined : shutdown.isPast ? 'danger' : 'warning'} sx={_styles.addMenuItemDescription}>
                  {!shutdown ? info.description : speexShutdownNotice(vendorType, shutdown).short}
                </Typography>
              </Box>
            </MenuItem>
          );
        })}
    </CloseablePopup>

    {/* Voice parameters + Service access panels for the active engine */}
    {activeEngine && (
      <SpeexConfigureEngineFull
        engine={activeEngine}
        isMobile={props.isMobile}
        onUpdate={handleEngineUpdate}
      />
    )}

    {/* TTS System Test (inline, dev mode only) */}
    {showSystemTest && <SpeexSystemTest />}

  </>;
}
