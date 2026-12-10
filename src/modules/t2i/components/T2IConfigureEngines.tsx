/**
 * T2IConfigureEngines - Image generation engine selection and configuration.
 *
 * Select-driven layout mirroring ASRxConfigureEngines: the Select doubles as
 * "active engine" and "configuration focus" - picking an engine switches both.
 * Its first entry is Auto: no pick stored, the engine follows the vendor priority.
 * Engines are auto-linked from configured LLM services (a link icon), or added
 * with an own key ('+ Add', a key icon; removable). Below the Select, the
 * vendor-specific configuration panel for the active engine.
 */

import * as React from 'react';

import { Alert, Box, Divider, ListDivider, ListItemDecorator, MenuItem, Option, Select, Typography } from '@mui/joy';
import KeyIcon from '@mui/icons-material/Key';
import LinkIcon from '@mui/icons-material/Link';

import { llmsGetVendorIcon } from '~/modules/llms/components/LLMVendorIcon';

import type { TextToImageProvider } from '~/common/components/useCapabilities';
import { ButtonServiceAdd } from '~/common/components/ButtonServiceAdd';
import { CloseablePopup } from '~/common/components/CloseablePopup';
import { ConfirmIconButton } from '~/common/components/ConfirmIconButton';
import { FormLabelStart } from '~/common/components/forms/FormLabelStart';
import { PhPaintBrush } from '~/common/components/icons/phosphor/PhPaintBrush';
import { useCapabilityTextToImage } from '~/common/components/useCapabilities';
import { themeZIndexOverMobileDrawer } from '~/common/app.theme';

import type { DT2IEngineAny, DT2IVendorType } from '../t2i.types';
import { t2iAreCredentialsValid, useT2IStore } from '../store-module-t2i';
import { t2iFindVendor, t2iListVendors } from '../vendors/vendors.registry';
import { t2iAutoProvider } from '../t2i.client';
import { T2IConfigureEngineFull } from './T2IConfigureEngineFull';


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
  optionRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 1,
    width: '100%',
  },
  selectValueLabel: {
    fontWeight: 500,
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
  selectValueSourceIcon: {
    ml: 0.5,
    fontSize: 16,
    color: 'text.tertiary',
  },
} as const;


const _AUTO = 'auto' as const;


// Source indicator icon: LLM-service-linked engines show a link; future manual
// (api-key) engines show a key; future system-provided engines show none
function _sourceIcon(provider: TextToImageProvider): React.ElementType | null {
  if (provider.modelServiceId) return LinkIcon;
  return KeyIcon;
}


export function T2IConfigureEngines(props: { isMobile: boolean }) {

  // state
  const [addMenuAnchor, setAddMenuAnchor] = React.useState<HTMLElement | null>(null);

  // external state
  const { mayWork, providers, activeProviderId, setActiveProviderId } = useCapabilityTextToImage();
  const pinnedEngineId = useT2IStore(state => state.activeEngineId); // the user's pick, null = Auto


  // external state - the engine instance behind the active provider (providerId = engineId), picked or Auto
  const activeEngine = useT2IStore(state => activeProviderId ? state.engines[activeProviderId] ?? null : null);


  // derived state
  const hasProviders = providers.length > 0;
  const autoProvider = t2iAutoProvider(providers); // what Auto picks, whatever the pin
  const isPinned = !!pinnedEngineId && providers.some(p => p.providerId === pinnedEngineId);
  const warnInvalidConfig = !!activeEngine && !t2iAreCredentialsValid(activeEngine);


  // handlers

  const handleSelectProvider = React.useCallback((_event: any, newValue: string | null) => {
    if (newValue)
      setActiveProviderId(newValue === _AUTO ? null : newValue);
  }, [setActiveProviderId]);

  const handleEngineUpdate = React.useCallback((updates: Partial<DT2IEngineAny>) => {
    if (activeProviderId)
      useT2IStore.getState().updateEngine(activeProviderId, updates);
  }, [activeProviderId]);

  const handleAddEngine = React.useCallback((vendorType: DT2IVendorType) => {
    setAddMenuAnchor(null);
    const { host, hostPlaceholder } = t2iFindVendor(vendorType)?.ownKey ?? {};
    const engineId = useT2IStore.getState().createEngine(vendorType, {
      credentials: { type: 'api-key', apiKey: '', ...(host === 'required' && hostPlaceholder && { apiHost: hostPlaceholder }) }, // a local server: its usual host
    });
    setActiveProviderId(engineId); // pinned: its key form opens below
  }, [setActiveProviderId]);

  const handleDeleteActive = React.useCallback(() => {
    if (!activeEngine || activeEngine.isAutoDetected || activeEngine.isAutoLinked) return;
    useT2IStore.getState().deleteEngine(activeEngine.engineId);
  }, [activeEngine]);


  // section header, as on the Voice Input and Output pages
  const header = <Divider inset='context' sx={{ mt: 0.5, mb: 1 }}>Image Generation <pre style={{ marginBlock: 0 }}> /draw</pre><PhPaintBrush sx={{ fontSize: 'lg', ml: 1, color: 'text.tertiary' }} /></Divider>;

  return <>

    {header}

    {/* Row: "Generation" label  +  Select */}
    <Box sx={_styles.row}>

      <FormLabelStart
        title='Generation'
        description={
          !hasProviders ? 'Please add engine'
            : warnInvalidConfig ? 'Incomplete'
              : !mayWork ? 'No models'
                : 'Active Engine'
        }
        tooltip={
          !hasProviders ? undefined
            : warnInvalidConfig ? 'Credentials are invalid or incomplete'
              : !mayWork ? 'The linked services have no models loaded yet. Refresh the models of a service in the AI Models settings.'
                : undefined
        }
        tooltipWarning={true}
      />

      <Box sx={_styles.selectGroup}>

        {/* Delete - only for engines with an own key; keyed so switching engines disarms it */}
        {activeEngine && !activeEngine.isAutoLinked && !activeEngine.isAutoDetected && (
          <ConfirmIconButton key={activeEngine.engineId} tooltip={`Remove ${activeEngine.label}`} onConfirm={handleDeleteActive} />
        )}

        <Select
          placeholder='None'
          disabled={!hasProviders}
          value={isPinned ? pinnedEngineId : _AUTO}
          onChange={handleSelectProvider}
          color={warnInvalidConfig ? 'danger' : 'neutral'}
          renderValue={(option) => {
            if (!option || Array.isArray(option)) return null;
            const isAuto = option.value === _AUTO;
            const provider = isAuto ? autoProvider : providers.find(p => p.providerId === option.value);
            if (!provider) return isAuto ? 'Auto' : null;
            return <ProviderLabel provider={provider} isAuto={isAuto} />;
          }}
          sx={{
            minWidth: 192,
            ...props.isMobile && { flex: 1 },
          }}
        >
          {/* Auto: no pick stored, the engine follows the vendor priority */}
          <Option value={_AUTO}>
            {autoProvider ? <ProviderLabel provider={autoProvider} isAuto /> : 'Auto'}
          </Option>
          <ListDivider />
          {providers.map(provider => (
            <Option key={provider.providerId} value={provider.providerId} disabled={!provider.configured && !!provider.modelServiceId /* own keys stay pickable, to fix */}>
              <ProviderLabel provider={provider} />
            </Option>
          ))}
        </Select>

        {/* Add an engine with an own key */}
        <ButtonServiceAdd
          isMobile={props.isMobile}
          isEmpty={!hasProviders}
          emptyHint=''
          menuOpen={!!addMenuAnchor}
          onClick={event => setAddMenuAnchor(event.currentTarget)}
        />

      </Box>

    </Box>

    {/* Vendor picker popup anchored to the Add button */}
    <CloseablePopup
      menu
      anchorEl={addMenuAnchor}
      onClose={() => setAddMenuAnchor(null)}
      placement='bottom-end'
      zIndex={themeZIndexOverMobileDrawer}
      sx={_styles.addMenu}
    >
      {t2iListVendors().filter(vendor => !!vendor.ownKey).map(vendor => {
        const VendorIcon = llmsGetVendorIcon(vendor.llmVendorId);
        return (
          <MenuItem key={vendor.vendorType} onClick={() => handleAddEngine(vendor.vendorType)} sx={_styles.addMenuItem}>
            <ListItemDecorator><VendorIcon /></ListItemDecorator>
            <Box sx={_styles.addMenuItemContent}>
              <Typography level='title-md' fontWeight={600}>{vendor.name}</Typography>
              <Typography level='body-sm'>{vendor.description}</Typography>
            </Box>
          </MenuItem>
        );
      })}
    </CloseablePopup>

    {/* Empty state */}
    {!hasProviders && (
      <Alert variant='soft'>
        No image engines yet. Add one with your own API key, or configure an AI service such as OpenAI in the AI Models settings.
      </Alert>
    )}

    {/* Configuration panel for the active engine */}
    {!!activeEngine && (
      <T2IConfigureEngineFull
        key={activeEngine.engineId} // per engine: open sections, the Test result
        engine={activeEngine}
        isMobile={props.isMobile}
        onUpdate={handleEngineUpdate}
      />
    )}

  </>;
}


function ProviderLabel(props: { provider: TextToImageProvider, isAuto?: boolean }) {
  const { provider } = props;
  const VendorIcon = llmsGetVendorIcon(provider.vendor);
  const SourceIcon = _sourceIcon(provider);
  return (
    <Box sx={_styles.optionRow}>
      <ListItemDecorator><VendorIcon /></ListItemDecorator>
      <Box sx={_styles.selectValueLabel}>{props.isAuto ? `Auto - ${provider.label}` : provider.label}</Box>
      {!props.isAuto && SourceIcon && <SourceIcon sx={_styles.selectValueSourceIcon} />}
    </Box>
  );
}
