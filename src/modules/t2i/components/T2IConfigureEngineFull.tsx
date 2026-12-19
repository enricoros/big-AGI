import * as React from 'react';

import { Box, Link, Typography } from '@mui/joy';
import KeyIcon from '@mui/icons-material/Key';
import LinkIcon from '@mui/icons-material/Link';

import { ExpanderSection } from '~/common/components/ExpanderSection';
import { FormApiKeyFields } from '~/common/components/forms/FormApiKeyFields';
import { stripUndefined } from '~/common/util/objectUtils';
import { useToggleableBoolean } from '~/common/util/hooks/useToggleableBoolean';

import type { DT2IEngineAny, DT2IEngineId } from '../t2i.types';
import { GPTImageSettings } from '../vendors/gptimage/GPTImageSettings';
import { GeminiSettings } from '../vendors/gemini/GeminiSettings';
import { ImagineArtSettings } from '../vendors/imagineart/ImagineArtSettings';
import { LocalAISettings } from '../vendors/localai/LocalAISettings';
import { OpenRouterSettings } from '../vendors/openrouter/OpenRouterSettings';
import { t2iAreCredentialsValid, useT2IStore } from '../store-module-t2i';
import { t2iFindVendor } from '../vendors/vendors.registry';
import { T2IEngineTestButtons, T2IEngineTestResult, useT2IEngineTest } from './T2IEngineTest';


// --- Profile panel (vendor-specific) ---

/**
 * An engine's settings, by its vendor, with the footer every vendor shares: 'Advanced...' where the vendor has more,
 * and 'Reset to defaults' once anything is picked - a reset stores no settings, every one back to Auto.
 */
function T2IEngineProfilePanel(props: {
  engine: DT2IEngineAny;
  onUpdate: (updates: Partial<DT2IEngineAny>) => void;
  footerEnd?: React.ReactNode; // e.g. the engine Test, in Settings
}) {

  // state
  const advanced = useToggleableBoolean(false, 'T2IEngineProfilePanel');

  const { engine, onUpdate } = props;
  const { profile } = engine;

  // a pick set back to Auto leaves no key behind: the profile holds only real picks
  const handleUpdateProfile = React.useCallback((update: object) => onUpdate({ profile: stripUndefined({ ...profile, ...update }) } as Partial<DT2IEngineAny>), [onUpdate, profile]);

  let panel: React.ReactNode;
  let hasAdvanced = false;
  switch (engine.vendorType) {
    case 't2i-azure':
    case 't2i-openai':
      hasAdvanced = true;
      panel = <GPTImageSettings vendorType={engine.vendorType} profile={engine.profile} advanced={advanced.on} onUpdateProfile={handleUpdateProfile} />;
      break;
    case 't2i-googleai':
      panel = (
        <GeminiSettings
          profile={engine.profile}
          serviceId={engine.credentials.type === 'llms-service' ? engine.credentials.serviceId : null}
          onUpdateProfile={handleUpdateProfile}
        />
      );
      break;
    case 't2i-localai':
      panel = <LocalAISettings profile={engine.profile} onUpdateProfile={handleUpdateProfile} />;
      break;
    case 't2i-openrouter':
      panel = <OpenRouterSettings profile={engine.profile} onUpdateProfile={handleUpdateProfile} />;
      break;
    case 't2i-imagineart':
      panel = <ImagineArtSettings profile={engine.profile} onUpdateProfile={handleUpdateProfile} />;
      break;
    default:
      const _exhaustiveCheck: never = engine;
      return <Typography level='body-sm' color='warning'>Unknown engine type {(engine as any)?.vendorType}</Typography>;
  }

  const hasPicks = Object.keys(profile).length > 0;

  return <>
    {panel}
    {(hasAdvanced || hasPicks || !!props.footerEnd) && (
      <Box sx={_styles.footer}>
        {hasAdvanced && (
          <Typography level='body-xs' onClick={advanced.toggle} sx={_styles.advancedToggle}>
            {advanced.on ? 'Hide Advanced' : 'Advanced...'}
          </Typography>
        )}
        <Box sx={{ flex: 1 }} />
        {hasPicks && (
          <Link component='button' color='neutral' level='body-xs' onClick={() => onUpdate({ profile: {} })}>
            Reset to defaults ...
          </Link>
        )}
        {props.footerEnd}
      </Box>
    )}
  </>;
}


/**
 * Store-connected profile panel for a given engine id - used by the Draw app's
 * inline Options expander, which knows the active engine id but not the instance.
 */
export function T2IEngineProfileEditor(props: { engineId: DT2IEngineId | null }) {
  const { engineId } = props;
  const engine = useT2IStore(state => engineId ? state.engines[engineId] ?? null : null);
  if (!engine || engine.isDeleted) return null;
  return (
    <T2IEngineProfilePanel
      engine={engine}
      onUpdate={updates => useT2IStore.getState().updateEngine(engine.engineId, updates)}
    />
  );
}


// --- Public component ---

export function T2IConfigureEngineFull(props: {
  engine: DT2IEngineAny;
  isMobile: boolean;
  onUpdate: (updates: Partial<DT2IEngineAny>) => void;
}) {
  const { engine, onUpdate } = props;

  // source discrimination: linked to an LLM service, or an own key; system-provided engines will discriminate here later
  const isLinked = engine.credentials.type === 'llms-service';
  const isInvalid = !t2iAreCredentialsValid(engine);

  // own key: the vendor's key form; an optional host hides behind 'Advanced', but stays visible once set
  const ownKey = engine.credentials.type === 'api-key' ? t2iFindVendor(engine.vendorType)?.ownKey : undefined;
  const advanced = useToggleableBoolean();

  const test = useT2IEngineTest(engine);

  // Service-access title and icon reflect the engine's source + validity
  const accessTitle =
    isLinked ? 'Linked to AI Service'
      : isInvalid ? 'Credentials (required)'
        : 'Credentials';
  const accessIcon =
    isLinked ? <LinkIcon fontSize='small' sx={{ opacity: 0.5 }} />
      : isInvalid ? <KeyIcon fontSize='small' sx={{ color: 'danger.solidBg' }} />
        : <KeyIcon fontSize='small' sx={{ opacity: 0.5 }} />;

  return <>

    {/* 1. Generation Parameters - static section, not collapsible */}
    {/* Box wrap collapses the ExpanderSection fragment (header + content) into a single
        parent-grid cell so the Topic's grid gap only applies between sections. */}
    <div>
      <ExpanderSection
        title={`${engine.label} options`}
        isCollapsible={false}
        initialExpanded={true}
        persistentDivider
      >
        <Box sx={_styles.sectionBody}>
          <T2IEngineProfilePanel engine={engine} onUpdate={onUpdate} footerEnd={<T2IEngineTestButtons test={test} disabled={isInvalid} />} />
          {test.result && <T2IEngineTestResult result={test.result} />}
        </Box>
      </ExpanderSection>
    </div>

    {/* 2. Service Access - defaults CLOSED, auto-opens when credentials invalid */}
    <Box>
      <ExpanderSection
        title={accessTitle}
        initialExpanded={isInvalid}
        expandRequest={isInvalid ? true : undefined}
        startDecorator={accessIcon}
        persistentDivider
      >
        <Box sx={_styles.sectionBody}>

          {isLinked && (
            <Typography level='body-xs'>
              Credentials inherited from your {engine.label} LLM service. Manage in Chat &gt; AI Services.
            </Typography>
          )}

          {engine.credentials.type === 'api-key' && ownKey && <>
            <FormApiKeyFields
              credentials={engine.credentials}
              onUpdate={credentials => onUpdate({ credentials })}
              keyAutoCompleteId={`${engine.vendorType}-key`}
              host={ownKey.host === 'required' ? 'required' : ownKey.host && (advanced.on || !!engine.credentials.apiHost) ? 'optional' : 'hidden'}
              hostAutoCompleteId={`${engine.vendorType}-host`}
              hostPlaceholder={ownKey.hostPlaceholder ?? ''}
            />
            {ownKey.host === 'optional' && (
              <Typography level='body-xs' onClick={advanced.toggle} sx={{ ..._styles.advancedToggle, ml: 'auto' }}>
                {advanced.on ? 'Hide Advanced' : 'Advanced'}
              </Typography>
            )}
          </>}

        </Box>
      </ExpanderSection>
    </Box>

  </>;
}


// --- styles ---

const _styles = {
  footer: {
    display: 'flex',
    alignItems: 'center',
    gap: 1,
  },
  advancedToggle: {
    lineHeight: 2, // makes the whole line be 24px
    textDecoration: 'underline',
    cursor: 'pointer',
    color: 'text.tertiary',
  },
  sectionBody: {
    display: 'flex',
    flexDirection: 'column',
    gap: 1.5,
    pt: 1,
    pb: 1,
  },
} as const;
