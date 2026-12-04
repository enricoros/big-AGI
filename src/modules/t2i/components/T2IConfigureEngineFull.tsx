import * as React from 'react';

import { Box, Link, Typography } from '@mui/joy';
import KeyIcon from '@mui/icons-material/Key';
import LinkIcon from '@mui/icons-material/Link';

import { ExpanderSection } from '~/common/components/ExpanderSection';
import { stripUndefined } from '~/common/util/objectUtils';
import { useToggleableBoolean } from '~/common/util/hooks/useToggleableBoolean';

import type { DT2IEngineAny, DT2IEngineId } from '../t2i.types';
import { GPTImageSettings } from '../vendors/gptimage/GPTImageSettings';
import { GeminiSettings } from '../vendors/gemini/GeminiSettings';
import { LocalAISettings } from '../vendors/localai/LocalAISettings';
import { OpenRouterSettings } from '../vendors/openrouter/OpenRouterSettings';
import { useT2IStore } from '../store-module-t2i';


// --- Profile panel (vendor-specific) ---

/**
 * An engine's settings, by its vendor, with the footer every vendor shares: 'Advanced...' where the vendor has more,
 * and 'Reset to defaults' once anything is picked - a reset stores no settings, every one back to Auto.
 */
function T2IEngineProfilePanel(props: {
  engine: DT2IEngineAny;
  onUpdate: (updates: Partial<DT2IEngineAny>) => void;
}) {

  // state
  const advanced = useToggleableBoolean(false, 'T2IEngineProfilePanel');

  const { engine, onUpdate } = props;
  const { profile } = engine;

  // a pick set back to Auto leaves no key behind: the profile holds only real picks
  const handleUpdateProfile = (update: object) => onUpdate({ profile: stripUndefined({ ...profile, ...update }) } as Partial<DT2IEngineAny>);

  let panel: React.ReactNode;
  let hasAdvanced = false;
  switch (engine.vendorType) {
    case 't2i-azure':
    case 't2i-openai':
      hasAdvanced = true;
      panel = <GPTImageSettings profile={engine.profile} advanced={advanced.on} onUpdateProfile={handleUpdateProfile} />;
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
    default:
      const _exhaustiveCheck: never = engine;
      return <Typography level='body-sm' color='warning'>Unknown engine type {(engine as any)?.vendorType}</Typography>;
  }

  const hasPicks = Object.keys(profile).length > 0;

  return <>
    {panel}
    {(hasAdvanced || hasPicks) && (
      <Box sx={_styles.footer}>
        {hasAdvanced && (
          <Typography level='body-xs' onClick={advanced.toggle} sx={_styles.advancedToggle}>
            {advanced.on ? 'Hide Advanced' : 'Advanced...'}
          </Typography>
        )}
        {hasPicks && (
          <Link component='button' color='neutral' level='body-xs' onClick={() => onUpdate({ profile: {} })} sx={{ ml: 'auto' }}>
            Reset to defaults ...
          </Link>
        )}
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

  // source discrimination: today every engine is auto-linked to an LLM service;
  // manual (api-key) and system-provided engines will discriminate here later
  const isLinked = engine.credentials.type === 'llms-service';

  const accessTitle = isLinked ? 'Linked to AI Service' : 'Credentials';
  const accessIcon = isLinked ? <LinkIcon fontSize='small' sx={{ opacity: 0.5 }} /> : <KeyIcon fontSize='small' sx={{ opacity: 0.5 }} />;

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
          <T2IEngineProfilePanel engine={engine} onUpdate={onUpdate} />
        </Box>
      </ExpanderSection>
    </div>

    {/* 2. Service Access - defaults CLOSED; manual (api-key) engines will put their credentials inputs here, as in ASRxConfigureEngineFull */}
    <Box>
      <ExpanderSection
        title={accessTitle}
        initialExpanded={false}
        startDecorator={accessIcon}
        persistentDivider
      >
        <Box sx={_styles.sectionBody}>
          <Typography level='body-xs'>
            {isLinked
              ? <>Credentials inherited from your {engine.label} LLM service. Manage in Chat &gt; AI Services.</>
              : <>This engine is not linked to an AI Service.</>}
          </Typography>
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
