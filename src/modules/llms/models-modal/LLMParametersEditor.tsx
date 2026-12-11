import * as React from 'react';

import { Box, IconButton, Tooltip } from '@mui/joy';
import AutoModeIcon from '@mui/icons-material/AutoMode';
import ClearIcon from '@mui/icons-material/Clear';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import PowerSettingsNewIcon from '@mui/icons-material/PowerSettingsNew';

import type { DLLMMaxOutputTokens } from '~/common/stores/llms/llms.types';
import { DModelParameterId, DModelParameterRegistry, DModelParameterSpec, DModelParameterSpecAny, DModelParameterValue, DModelParameterValues, getAllModelParameterValues, LLMImplicitParametersRuntimeFallback } from '~/common/stores/llms/llms.parameters';
import { FormSelectControl } from '~/common/components/forms/FormSelectControl';
import { FormSliderControl } from '~/common/components/forms/FormSliderControl';
import { FormSwitchControl } from '~/common/components/forms/FormSwitchControl';
import { FormTextField } from '~/common/components/forms/FormTextField';
import { InlineError } from '~/common/components/InlineError';
import { llmChatPricing_enumValueMultiplier } from '~/common/stores/llms/llms.pricing';
import { webGeolocationRequest } from '~/common/util/webGeolocationUtils';

import { AnthropicSkillsConfig } from './AnthropicSkillsConfig';
import { OpenRouterWebToolsConfig } from './OpenRouterWebToolsConfig';
import { TooltipOutlined } from '~/common/components/TooltipOutlined';


const _UNSPECIFIED = '_UNSPECIFIED' as const;


// Vendor-specific effort options - descending order, filtered per-model by enumValues

const _antEffortOptions = [
  { value: 'max', label: 'Max', description: 'Deepest reasoning' } as const,
  { value: 'xhigh', label: 'X-High', description: 'Extended' } as const,
  { value: 'high', label: 'High', description: 'Maximum capability' } as const,
  { value: 'medium', label: 'Medium', description: 'Balanced' } as const,
  { value: 'low', label: 'Low', description: 'Most efficient' } as const,
  { value: _UNSPECIFIED, label: 'Default', description: 'Default (High)' } as const,
] as const;

const _gemEffortOptions = [
  { value: 'xhigh', label: 'X-High', description: 'Deepest reasoning' } as const,
  { value: 'high', label: 'High', description: 'Deep reasoning' } as const,
  { value: 'medium', label: 'Medium', description: 'Balanced reasoning' } as const,
  { value: 'low', label: 'Low', description: 'Quick responses' } as const,
  { value: 'minimal', label: 'Minimal', description: 'Fastest, least reasoning' } as const,
  { value: _UNSPECIFIED, label: 'Default', description: 'Model decides' } as const,
] as const;

const _oaiEffortOptions = [
  { value: 'max', label: 'Max', description: 'Deepest reasoning (GPT-5.6+)' } as const,
  { value: 'xhigh', label: 'X-High', description: 'Hardest thinking, best quality' } as const,
  { value: 'high', label: 'High', description: 'Deep, thorough analysis' } as const,
  { value: 'medium', label: 'Medium', description: 'Balanced reasoning depth' } as const,
  { value: 'low', label: 'Low', description: 'Quick, concise responses' } as const,
  { value: 'minimal', label: 'Minimal', description: 'Fastest, cheapest, least reasoning' } as const,
  { value: 'none', label: 'None', description: 'No reasoning' } as const,
  { value: _UNSPECIFIED, label: 'Default', description: 'Default value (unset)' } as const,
] as const;

// The top entry of the OpenAI effort picker on models with the llmVndOaiPersistent parameter: one choice for the user, two
// parameters underneath (the API takes persistent reasoning in place of the effort level)
const _OAI_EFFORT_PERSISTENT = '_persistent';
const _oaiEffortPersistentOption = { value: _OAI_EFFORT_PERSISTENT, label: 'Persistent', description: 'Works until done, up to 24h. New chats only' } as const;

const _miscEffortOptions = [
  { value: 'max', label: 'Max', description: 'Hardest thinking' } as const,
  { value: 'high', label: 'High', description: 'Multi-step reasoning' } as const,
  { value: 'low', label: 'Low', description: 'Light thinking' } as const,
  { value: 'none', label: 'Off', description: 'Disable thinking mode' } as const,
  { value: _UNSPECIFIED, label: 'Default', description: 'Model Default' } as const,
] as const;

/** Registry values of K absent from an options table - `never` when the table lists them all */
type _OptionsMissingValues<K extends DModelParameterId, T extends { value: string }> = Exclude<DModelParameterValue<K>, T['value']>;

/**
 * Narrows an options table to the values the model allows (its `enumValues`, else the registry's).
 * Filtering only removes, so every table must list every registry value - typechecked per call site: a value
 * added to the registry fails the build at every picker that lacks it, instead of silently never showing (#1228).
 */
export function llmParametersFilterEffortOptions<K extends DModelParameterId, T extends { value: string, label: string }>(
  options: readonly T[] & ([_OptionsMissingValues<K, T>] extends [never] ? unknown : { missingRegistryValues: _OptionsMissingValues<K, T> }),
  spec: DModelParameterSpecAny | undefined,
  registryKey: K,
): T[] | null {
  if (!spec) return null;
  const registry = DModelParameterRegistry[registryKey];
  const allowedSet = new Set((spec.enumValues as readonly string[] | undefined) ?? ('values' in registry ? registry.values : []));
  const filtered = options.filter(o => o.value === _UNSPECIFIED || allowedSet.has(o.value));
  // 'Thinking' label nuance: on a graded model (low/max present) 'high' is a rung on the scale -> 'High';
  // on a pure toggle ({none,high}, e.g. Qwen/GLM/Nemotron) it just means enabled -> 'On'
  if (registryKey === 'llmVndMiscEffort' && !allowedSet.has('low') && !allowedSet.has('max'))
    return filtered.map(o => o.value === 'high' ? { ...o, label: 'On' } as T : o);
  return filtered;
}


const _oaiReasoningModeOptions = [
  { value: 'pro', label: 'Pro', description: 'Additional model work for the hardest problems' } as const,
  { value: _UNSPECIFIED, label: 'Default', description: 'Standard reasoning (mode omitted)' } as const,
] as const;
// 'standard' equals the omitted default and is no longer pickable; kept only so an already-stored value still renders
const _oaiReasoningModeLegacyOptions = [
  ..._oaiReasoningModeOptions,
  { value: 'standard', label: 'Standard', description: 'Regular reasoning' } as const,
] as const;

// the price follows per model, from the parameter spec over the registry (llmChatPricing_enumValueMultiplier)
const _oaiServiceTierOptions = [
  { value: _UNSPECIFIED, label: 'Standard', description: 'Standard processing' } as const,
  { value: 'flex', label: 'Flex', description: 'Slower' } as const,
  { value: 'fast', label: 'Fast', description: 'Up to 2.5x faster' } as const,
  { value: 'ultrafast', label: 'Ultrafast', description: 'Up to 6x faster' } as const,
] as const;

const _verbosityOptions = [
  { value: 'high', label: 'Detailed', description: 'Thorough responses, great for audits' } as const,
  { value: 'medium', label: 'Balanced', description: 'Standard detail level (default)' } as const,
  { value: 'low', label: 'Brief', description: 'Concise responses' } as const,
  { value: _UNSPECIFIED, label: 'Default', description: 'Default value (unset)' } as const,
] as const;
const _webSearchContextOptions = [
  { value: 'high', label: 'Comprehensive', description: 'Largest, highest cost, slower' } as const,
  { value: 'medium', label: 'Medium', description: 'Balanced context, cost, and speed' } as const,
  { value: 'low', label: 'Low', description: 'Smallest, cheapest, fastest' } as const,
  { value: _UNSPECIFIED, label: 'Off', description: 'Default (disabled)' } as const,
] as const;
const _perplexitySearchModeOptions = [
  { value: _UNSPECIFIED, label: 'Default', description: 'General web sources' },
  { value: 'academic', label: 'Academic', description: 'Scholarly and peer-reviewed sources' },
] as const;
const _perplexityDateFilterOptions = [
  { value: _UNSPECIFIED, label: 'All Time', description: 'No date restriction' },
  { value: '1m', label: 'Last Month', description: 'Results from last 30 days' },
  { value: '3m', label: 'Last 3 Months', description: 'Results from last 90 days' },
  { value: '6m', label: 'Last 6 Months', description: 'Results from last 6 months' },
  { value: '1y', label: 'Last Year', description: 'Results from last 12 months' },
] as const;

const _geminiAspectRatioOptions = [
  { value: _UNSPECIFIED, label: 'Auto', description: 'Model decides' },
  { value: '1:1', label: '1:1', description: 'Square' },
  { value: '2:3', label: '2:3', description: 'Portrait' },
  { value: '3:2', label: '3:2', description: 'Landscape' },
  { value: '3:4', label: '3:4', description: 'Portrait' },
  { value: '4:3', label: '4:3', description: 'Landscape' },
  { value: '4:5', label: '4:5', description: 'Portrait' },
  { value: '5:4', label: '5:4', description: 'Landscape' },
  { value: '9:16', label: '9:16', description: 'Tall portrait' },
  { value: '16:9', label: '16:9', description: 'Wide landscape' },
  { value: '21:9', label: '21:9', description: 'Ultra wide' },
  { value: '1:4', label: '1:4', description: 'Banner, tall' },
  { value: '4:1', label: '4:1', description: 'Banner, wide' },
  { value: '1:8', label: '1:8', description: 'Strip, tall' },
  { value: '8:1', label: '8:1', description: 'Strip, wide' },
] as const;

const _geminiImageSizeOptions = [
  { value: _UNSPECIFIED, label: 'Default', description: '1K (default)' },
  { value: '1K', label: '1K', description: 'Default' },
  { value: '2K', label: '2K', description: '2K' },
  { value: '4K', label: '4K', description: '4K' },
] as const;

const _geminiCodeExecutionOptions = [
  { value: 'auto', label: 'On', description: 'Enable code generation and execution' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;

const _geminiGoogleSearchOptions = [
  { value: 'unfiltered', label: 'On', description: 'Web Search' },
  { value: '1d', label: 'Last Day', description: 'Last 24 hours' },
  { value: '1w', label: 'Last Week', description: 'Recent results' },
  { value: '1m', label: 'Last Month', description: 'Results from last month' },
  { value: '1y', label: 'Last Year', description: 'Results since last year' },
  // { value: '6m', label: 'Last 6 Months', description: 'Results from last 6 months' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Default (disabled)' },
] as const;

const _geminiUrlContextOptions = [
  { value: 'auto', label: 'On', description: 'Read content from URLs' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;

const _geminiAgentVizOptions = [
  { value: _UNSPECIFIED, label: 'Auto', description: 'Default - agent may include charts/images' },
  { value: 'off', label: 'Off', description: 'Text only (better when merging multiple reports)' },
] as const;

const _geminiMediaResolutionOptions = [
  { value: 'mr_high', label: 'High', description: 'Best quality' },
  { value: 'mr_medium', label: 'Medium', description: 'Balanced' },
  { value: 'mr_low', label: 'Low', description: 'Fast' },
  { value: _UNSPECIFIED, label: 'Auto', description: 'Default' },
] as const;

const _antWebSearchOptions = [
  { value: 'auto', label: 'On', description: 'Enable web search for real-time information' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;

const _antWebFetchOptions = [
  { value: 'auto', label: 'On', description: 'Enable fetching web content and PDFs' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;

const _deepseekWebSearchOptions = [
  { value: 'auto', label: 'On', description: 'Search and cite; deeper with thinking on' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;

const _deepseekReadUrlOptions = [
  { value: 'auto', label: 'On', description: 'Read the links in the message' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;

// const _moonshotWebSearchOptions = [
//   { value: 'auto', label: 'On', description: 'Enable Kimi $web_search ($0.005 per search)' },
//   { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
// ] as const;

const _imageGenerationOptions = [
  { value: _UNSPECIFIED, label: 'Off', description: 'Default (disabled)' },
  { value: 'mq', label: 'Standard', description: 'Quick gen' },
  { value: 'hq', label: 'High Quality', description: 'Best looks' },
  { value: 'max', label: 'Max', description: 'Slowest, priciest' },
] as const;

const _oaiCodeInterpreterOptions = [
  { value: 'auto', label: 'On', description: 'Python code execution ($0.03/container)' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;


// XAI

const _xaiWebSearchOptions = [
  { value: 'auto', label: 'On', description: 'Real-time web results' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;

const _xaiXSearchOptions = [
  { value: 'auto', label: 'On', description: 'Active (Big-AGI default)' },
  { value: 'off', label: 'Off', description: 'Disabled' },
] as const;

const _xaiCodeExecutionOptions = [
  { value: 'auto', label: 'On', description: 'Server-side code execution' },
  { value: _UNSPECIFIED, label: 'Off', description: 'Disabled (default)' },
] as const;

const _xaiSearchIntervalOptions = [
  { value: _UNSPECIFIED, label: 'No Filter', description: 'No date restriction' },
  // Note: the wire format also accepts 'unfiltered', but we use _UNSPECIFIED (undefined) for clarity - both are equivalent on the server
  // { value: 'unfiltered', ... },
  { value: '1d', label: 'Last Day', description: 'Results from last 24 hours' },
  { value: '1w', label: 'Last Week', description: 'Results from last 7 days' },
  { value: '1m', label: 'Last Month', description: 'Results from last 30 days' },
  { value: '6m', label: 'Last 6 Months', description: 'Results from last 6 months' },
  { value: '1y', label: 'Last Year', description: 'Results from last 12 months' },
] as const;


export function LLMParametersEditor(props: {
  // constants
  maxOutputTokens: DLLMMaxOutputTokens,
  parameterSpecs: DModelParameterSpecAny[],
  parameterOmitTemperature?: boolean,
  baselineParameters: DModelParameterValues,

  // value and onChange for the parameters
  parameters: undefined | DModelParameterValues,
  onChangeParameter: (parameterValue: DModelParameterValues) => void,
  onRemoveParameter: (parameterId: DModelParameterId) => void,

  // rendering options
  simplified?: boolean,
}) {

  // registry (const) values
  const defAntTB = DModelParameterRegistry['llmVndAntThinkingBudget'];
  const defGemTB = DModelParameterRegistry['llmVndGeminiThinkingBudget'];

  // specs: whether a models supports a parameter
  const modelParamSpec: Partial<{ [K in DModelParameterId]: DModelParameterSpec<K> }> = React.useMemo(() =>
      Object.fromEntries((props.parameterSpecs ?? []).map(spec => [spec.paramId, spec]))
    , [props.parameterSpecs]);


  // enum options: one memo for all vendors, filtered to each model's allowed values (via parameterSpec.enumValues)
  const { antEffortOptions, gemEffortOptions, gemAspectRatioOptions, gemImageSizeOptions, oaiEffortOptions, miscEffortOptions, oaiServiceTierOptions, oaiWebSearchOptions } = React.useMemo(() => {
    // web search: filter to the model's allowed levels; when restricted to a single level (e.g. Sakana's
    // bare on/off web_search), relabel that lone level as a plain "On" (the "Off" entry is kept as-is).
    const ws = llmParametersFilterEffortOptions(_webSearchContextOptions, modelParamSpec['llmVndOaiWebSearchContext'], 'llmVndOaiWebSearchContext');
    const wsOnOff = ws?.filter(o => o.value !== _UNSPECIFIED).length === 1;
    const tierSpec = modelParamSpec['llmVndOaiServiceTier'];
    const oaiEffort = llmParametersFilterEffortOptions(_oaiEffortOptions, modelParamSpec['llmVndOaiEffort'], 'llmVndOaiEffort');
    const oaiPersistentSpec = modelParamSpec['llmVndOaiPersistent'];
    return {
      antEffortOptions: llmParametersFilterEffortOptions(_antEffortOptions, modelParamSpec['llmVndAntEffort'], 'llmVndAntEffort'),
      gemEffortOptions: llmParametersFilterEffortOptions(_gemEffortOptions, modelParamSpec['llmVndGemEffort'], 'llmVndGemEffort'),
      gemAspectRatioOptions: llmParametersFilterEffortOptions(_geminiAspectRatioOptions, modelParamSpec['llmVndGeminiAspectRatio'], 'llmVndGeminiAspectRatio'),
      gemImageSizeOptions: llmParametersFilterEffortOptions(_geminiImageSizeOptions, modelParamSpec['llmVndGeminiImageSize'], 'llmVndGeminiImageSize'),
      oaiEffortOptions: oaiEffort && oaiPersistentSpec && !oaiPersistentSpec.hidden ? [_oaiEffortPersistentOption, ...oaiEffort] : oaiEffort,
      miscEffortOptions: llmParametersFilterEffortOptions(_miscEffortOptions, modelParamSpec['llmVndMiscEffort'], 'llmVndMiscEffort'),
      oaiServiceTierOptions: llmParametersFilterEffortOptions(_oaiServiceTierOptions, tierSpec, 'llmVndOaiServiceTier')?.map(o => {
        const m = o.value !== _UNSPECIFIED && tierSpec && llmChatPricing_enumValueMultiplier(tierSpec, o.value);
        return !m ? o : { ...o, description: `${o.description}, ${m === 0.5 ? 'half' : `${m}x`} price` };
      }) ?? null,
      oaiWebSearchOptions: ws?.map(o => (wsOnOff && o.value !== _UNSPECIFIED) ? { ...o, label: 'On' } : o) ?? null,
    };
  }, [modelParamSpec]);


  // current values: { ...fallback, ...baseline, ...user }
  const allParameters = getAllModelParameterValues(props.baselineParameters, props.parameters);
  const {
    llmResponseTokens = LLMImplicitParametersRuntimeFallback.llmResponseTokens, // fallback for undefined, result is number | null
    llmTemperature, // number: sent, unless the control is locked; null: the model takes none; undefined: not set - neither is sent, and the vendor's default applies
    llmForceNoStream,
    llmVndAntCodeSandbox,
    llmVndAntEffort,
    llmVndAntInfSpeed,
    llmVndAntSkills,
    llmVndAntThinkingBudget,
    llmVndAntWebDynamic,
    llmVndAntWebFetch,
    llmVndAntWebFetchMaxUses,
    llmVndAntWebSearch,
    llmVndAntWebSearchMaxUses,
    llmVndDeepseekReadUrl,
    llmVndDeepseekWebSearch,
    llmVndGemEffort,
    llmVndGeminiAgentViz,
    llmVndGeminiAspectRatio,
    llmVndGeminiCodeExecution,
    llmVndGeminiGoogleSearch,
    llmVndGeminiImageSize,
    llmVndGeminiMediaResolution,
    llmVndGeminiThinkingBudget,
    llmVndGeminiUrlContext,
    llmVndMiscEffort,
    // llmVndMoonshotWebSearch,
    llmVndOaiEffort,
    llmVndOaiPersistent,
    llmVndOaiReasoningMode,
    llmVndOaiRestoreMarkdown,
    llmVndOaiServiceTier,
    llmVndOaiWebSearchContext,
    llmVndOaiWebSearchGeolocation,
    llmVndOaiImageGeneration,
    llmVndOaiCodeInterpreter,
    llmVndOaiVerbosity,
    llmVndOrtWebFetch,
    llmVndOrtWebSearch,
    llmVndOrtWebToolsAdvanced,
    llmVndPerplexityDateFilter,
    llmVndPerplexitySearchMode,
    llmVndXaiCodeExecution,
    llmVndXaiSearchInterval,
    llmVndXaiWebSearch,
    llmVndXaiXSearch,
    llmVndXaiXSearchHandles,
  } = allParameters;


  // state (here because the initial state depends on props)
  const tempAboveOne = llmTemperature !== null && llmTemperature !== undefined && llmTemperature > 1;
  const [overheatToggle, setOverheat] = React.useState(tempAboveOne);
  // derive overheat from both the local toggle and the live value, so a temperature > 1 set elsewhere
  // (e.g. the Model Configuration dialog or the chat-side panel) reactively unlocks 0..2 in every editor instance
  const overheat = overheatToggle || tempAboveOne;
  const showOverheatButton = overheat || llmTemperature === 1 || tempAboveOne;


  // handlers

  const { onChangeParameter, onRemoveParameter } = props;

  const handleOverheatToggle = React.useCallback(() => {
    // snap to 1 when disabling overheating
    if (overheat && tempAboveOne)
      onChangeParameter({ llmTemperature: 1 });

    // toggle overheating - flip the derived value (not the raw toggle), so disabling works
    // even when overheat is on only because the live temperature > 1 was set elsewhere
    setOverheat(!overheat);
  }, [onChangeParameter, overheat, tempAboveOne]);


  // semantics
  function showParam(paramId: DModelParameterId): boolean {
    return paramId in modelParamSpec && !modelParamSpec[paramId]?.hidden;
  }

  // Anthropic adaptive(-1)/extended(>1024) thinking disables temperature control
  const _antThinkingDefined = 'llmVndAntThinkingBudget' in modelParamSpec;
  const antThinkingEnabled = _antThinkingDefined && !!llmVndAntThinkingBudget; // both mullish mean "off"
  const antThinkingEnabled_Adaptive = antThinkingEnabled && llmVndAntThinkingBudget === -1;
  const antThinkingShown = _antThinkingDefined && !modelParamSpec['llmVndAntThinkingBudget']?.hidden;
  const antThinkingAdaptiveOnly = modelParamSpec['llmVndAntThinkingBudget']?.initialValue === -1; // 4.6+ adaptive sentinel: a Thinking switch, not a budget slider
  const antInfSpeedSpec = modelParamSpec['llmVndAntInfSpeed'];
  const antInfSpeedTier = antInfSpeedSpec?.enumValues?.[0];
  const antInfSpeedMult = antInfSpeedSpec && antInfSpeedTier && llmChatPricing_enumValueMultiplier(antInfSpeedSpec, antInfSpeedTier);

  const gemThinkingAuto = llmVndGeminiThinkingBudget === undefined;
  const gemThinkingOff = llmVndGeminiThinkingBudget === 0;

  // Get the range override if available for Gemini thinking budget
  const gemTBSpec = modelParamSpec['llmVndGeminiThinkingBudget'];
  const gemTBMinMax = gemTBSpec?.rangeOverride || defGemTB.range;

  // check if web search should be disabled (OpenAI-only)
  // 2026-02-17: NOTE: formerly we checked for `llmVndOaiEffort === 'minimal' || llmVndOaiEffort === 'none'`, but seems to be working now
  //             Now this seems to be still the case for llmVndOaiEffort === 'minimal' (gpt 5.0 and before), 5.1/5.2 work even with 'none'
  const oaiSkipSearchOnMinimalEffort = llmVndOaiEffort === 'minimal';

  // [2026-07-09, OpenAI] reasoning models unlock temperature at effort 'none' (mirrors the hotfixOmitTemperature bypass in aix.client)
  const oaiTempUnlockedByNoReasoning = !!props.parameterOmitTemperature && llmVndOaiEffort === 'none';

  // locked on the models that take no temperature (LLM_IF_NoTemperature, unless effort 'none' unlocks it), and while Anthropic thinking is on
  const tempLocked = (!!props.parameterOmitTemperature && !oaiTempUnlockedByNoReasoning) || antThinkingEnabled;

  return <>

    {!(props.simplified && props.parameterOmitTemperature) && <FormSliderControl
      title={<span style={{ minWidth: 100 }}>Temperature</span>} ariaLabel='Model Temperature'
      description={
        antThinkingEnabled_Adaptive ? 'Off (adaptive)' : antThinkingEnabled ? 'Off (thinking)'
          : llmTemperature === null ? (oaiTempUnlockedByNoReasoning ? 'Default' : 'Unsupported')
            : llmTemperature === undefined ? 'Default'
              : llmTemperature < 0.33 ? 'More strict'
                : llmTemperature > 1 ? 'Extra hot ♨️'
                  : llmTemperature > 0.67 ? 'Larger freedom' : 'Creativity'
      }
      disabled={tempLocked}
      min={0}
      max={overheat ? 2 : 1}
      step={0.1}
      defaultValue={0.5 /* FIXME: this wasn't FALLBACK_LLM_PARAM_TEMPERATURE, but we shall not need this */}
      valueLabelDisplay={typeof llmTemperature !== 'number' ? 'off' // no value is sent: none to show
        : props.parameters?.llmTemperature === undefined || antThinkingEnabled ? 'auto' : 'on'} // detect user-overridden or not
      value={llmTemperature ?? ( // nullish: single thumb when interactive (not set, or unlocked), collapsed two-thumb 'empty' look only when disabled - an array on a live slider becomes a range control
        !tempLocked ? 0.5 // where the thumb rests while no temperature is sent
          : overheat ? [1, 1] : [0.5, 0.5]
      )}
      onChange={value => onChangeParameter({ llmTemperature: Array.isArray(value) ? value[0] : value })}
      styleNoTrack={typeof llmTemperature !== 'number'} // no value is sent: no filled track
      startAdornment={
        // the only way back to no temperature: any touch of the slider sets a value
        <TooltipOutlined title='Model default'>
          <IconButton
            disabled={props.parameters?.llmTemperature === undefined}
            onClick={() => onRemoveParameter('llmTemperature')} sx={{ ml: -1, mr: 1.5 }}
          >
            <ClearIcon />
          </IconButton>
        </TooltipOutlined>
      }
      endAdornment={
        <TooltipOutlined title={overheat ? 'Disable LLM Overheating' : 'Increase Max LLM Temperature to 2'}>
          <IconButton
            disabled={!showOverheatButton}
            variant={overheat ? 'soft' : 'plain'} color={overheat ? 'danger' : 'neutral'}
            onClick={handleOverheatToggle} sx={{ ml: 1.5, mr: -1 }}
          >
            <LocalFireDepartmentIcon />
          </IconButton>
        </TooltipOutlined>
      }
    />}

    {llmResponseTokens === null || props.maxOutputTokens === null ? (
      <InlineError error='Max Output Tokens: Token computations are disabled because this model does not declare the context window size.' />
    ) : !props.simplified && (
      <Box sx={{ mr: 1 }}>
        <FormSliderControl
          title={<span style={{ minWidth: 100 }}>Output Tokens</span>} ariaLabel='Model Max Tokens'
          description='Max Size'
          min={256} max={props.maxOutputTokens} step={256} defaultValue={1024}
          valueLabelDisplay={props.parameters?.llmResponseTokens !== undefined ? 'on' : 'auto'} // detect user-overridden or not
          value={llmResponseTokens}
          onChange={value => onChangeParameter({ llmResponseTokens: value })}
        />
      </Box>
    )}


    {/* pre-Effort: Anthropic [thinking switch (adaptive-only models, e.g. Opus 5, Sonnet 5.5) | thinking budget, effort, ...] */}
    {antThinkingShown && antThinkingAdaptiveOnly ? (
      <FormSwitchControl
        title='Thinking'
        description={antThinkingEnabled ? 'Adaptive (model decides)' : 'Off'}
        tooltip='Adaptive: the model decides when and how much to reason. Off: no up-front reasoning, faster first token, effort capped at High.'
        checked={antThinkingEnabled}
        onChange={on => {
          if (on) onRemoveParameter('llmVndAntThinkingBudget'); // back to the model's initial value (-1, adaptive)
          else {
            onChangeParameter({ llmVndAntThinkingBudget: null });
            if (llmVndAntEffort === 'xhigh' || llmVndAntEffort === 'max') onRemoveParameter('llmVndAntEffort'); // not legal with thinking off
          }
        }}
      />
    ) : antThinkingShown && (
      <FormSliderControl
        title={antThinkingEnabled ? 'Thinking Budget' : 'Disabled'} ariaLabel='Anthropic Extended Thinking Token Budget'
        description='Tokens'
        min={defAntTB.range[0]} max={defAntTB.range[1]} step={1024}
        valueLabelDisplay={antThinkingEnabled ? 'on' : 'off'}
        value={llmVndAntThinkingBudget ?? 0}
        disabled={!antThinkingEnabled}
        onChange={value => onChangeParameter({ llmVndAntThinkingBudget: value })}
        endAdornment={
          <Tooltip arrow disableInteractive title={antThinkingEnabled ? 'Disable Thinking' : 'Enable Thinking'}>
            <IconButton
              variant={antThinkingEnabled ? 'outlined' : 'solid'}
              onClick={() => antThinkingEnabled
                ? onChangeParameter({ llmVndAntThinkingBudget: null })
                : onRemoveParameter('llmVndAntThinkingBudget')
              }
              sx={{ ml: 2 }}
            >
              <ClearIcon />
            </IconButton>
          </Tooltip>
        }
      />
    )}


    {/* Anthropic Effort */}
    {showParam('llmVndAntEffort') && antEffortOptions && (
      <FormSelectControl
        title='Effort'
        tooltip='Controls thinking depth. Max = deepest reasoning with no constraints. Works alongside thinking budget.'
        value={llmVndAntEffort ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndAntEffort');
          else onChangeParameter({ llmVndAntEffort: value });
        }}
        options={antThinkingAdaptiveOnly && !antThinkingEnabled ? antEffortOptions.filter(o => o.value !== 'xhigh' && o.value !== 'max') : antEffortOptions} // xhigh/max need thinking on
      />
    )}
    {/* Gemini Thinking Level */}
    {showParam('llmVndGemEffort') && gemEffortOptions && (
      <FormSelectControl
        title='Thinking Level'
        tooltip='Controls internal reasoning depth. When unset, uses the model default.'
        value={llmVndGemEffort ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndGemEffort');
          else onChangeParameter({ llmVndGemEffort: value });
        }}
        options={gemEffortOptions}
      />
    )}
    {/* OpenAI Reasoning Effort */}
    {showParam('llmVndOaiEffort') && oaiEffortOptions && (
      <FormSelectControl
        title='Reasoning Effort'
        tooltip='Controls how much effort the model spends on reasoning'
        value={llmVndOaiPersistent && showParam('llmVndOaiPersistent') ? _OAI_EFFORT_PERSISTENT : llmVndOaiEffort ?? _UNSPECIFIED}
        onChange={(value) => {
          // persistent reasoning takes the place of the effort, which keeps its value for when the user picks a level again
          if (value === _OAI_EFFORT_PERSISTENT) return onChangeParameter({ llmVndOaiPersistent: '24h' });
          if (llmVndOaiPersistent) onRemoveParameter('llmVndOaiPersistent');
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndOaiEffort');
          else onChangeParameter({ llmVndOaiEffort: value });
        }}
        options={oaiEffortOptions}
      />
    )}
    {/* OpenAI Reasoning Mode (GPT-5.6+) */}
    {showParam('llmVndOaiReasoningMode') && (
      <FormSelectControl
        title='Reasoning Mode'
        tooltip='Pro mode performs additional model work for difficult tasks; token usage is higher, billed at standard rates'
        value={llmVndOaiReasoningMode ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndOaiReasoningMode');
          else onChangeParameter({ llmVndOaiReasoningMode: value });
        }}
        options={llmVndOaiReasoningMode === 'standard' ? _oaiReasoningModeLegacyOptions : _oaiReasoningModeOptions}
      />
    )}
    {/* OpenAI Service Tier */}
    {showParam('llmVndOaiServiceTier') && oaiServiceTierOptions && (
      <FormSelectControl
        title='Service Tier'
        tooltip='Flex: slower at half price. Fast: faster at 2x price. Ultrafast: fastest at 6x price. A downgraded request bills at standard rates.'
        value={llmVndOaiServiceTier ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndOaiServiceTier');
          else onChangeParameter({ llmVndOaiServiceTier: value });
        }}
        options={oaiServiceTierOptions}
      />
    )}
    {/* Moonshot/Z.ai Thinking */}
    {showParam('llmVndMiscEffort') && miscEffortOptions && (
      <FormSelectControl
        title='Thinking'
        tooltip='Enable or disable extended thinking mode'
        value={llmVndMiscEffort ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndMiscEffort');
          else onChangeParameter({ llmVndMiscEffort: value });
        }}
        options={miscEffortOptions}
      />
    )}


    {showParam('llmVndAntWebSearch') && (
      <FormSelectControl
        title='Web Search'
        tooltip='Enable web search for real-time information retrieval'
        value={llmVndAntWebSearch ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value || value === 'off') onRemoveParameter('llmVndAntWebSearch');
          else onChangeParameter({ llmVndAntWebSearch: value });
        }}
        options={_antWebSearchOptions}
      />
    )}

    {showParam('llmVndAntWebSearchMaxUses') && llmVndAntWebSearch === 'auto' && <Box sx={{ ml: 2, mt: -1 }}>
      <FormSliderControl
        title='Max Searches' ariaLabel='Anthropic Web Search Max Uses'
        description={llmVndAntWebSearchMaxUses === undefined ? 'Default' : `Per step (${llmVndAntWebSearchMaxUses})`}
        disabled={llmVndAntWebSearchMaxUses === undefined}
        min={1} max={50} step={1}
        value={llmVndAntWebSearchMaxUses ?? 10}
        valueLabelDisplay={llmVndAntWebSearchMaxUses !== undefined ? 'auto' : 'off'}
        onChange={value => onChangeParameter({ llmVndAntWebSearchMaxUses: value })}
        startAdornment={
          <Tooltip arrow disableInteractive title={llmVndAntWebSearchMaxUses === undefined ? 'Enable limit' : 'Reset to default'}>
            <IconButton
              // size='sm'
              variant={llmVndAntWebSearchMaxUses === undefined ? 'soft' : 'plain'}
              onClick={() => {
                if (llmVndAntWebSearchMaxUses !== undefined) onRemoveParameter('llmVndAntWebSearchMaxUses');
                else onChangeParameter({ llmVndAntWebSearchMaxUses: 10 });
              }}
              sx={{ ml: 'auto', mr: 1 }}
            >
              <ClearIcon />
            </IconButton>
          </Tooltip>
        }
        sliderSx={{ maxWidth: 148 }}
      />
    </Box>}

    {showParam('llmVndAntWebFetch') && (
      <FormSelectControl
        title='Web Fetch'
        tooltip='Enable fetching full content from web pages and PDF documents'
        value={llmVndAntWebFetch ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value || value === 'off') onRemoveParameter('llmVndAntWebFetch');
          else onChangeParameter({ llmVndAntWebFetch: value });
        }}
        options={_antWebFetchOptions}
      />
    )}

    {showParam('llmVndAntWebFetchMaxUses') && llmVndAntWebFetch === 'auto' && <Box sx={{ ml: 2, mt: -1 }}>
      <FormSliderControl
        title='Max Fetches' ariaLabel='Anthropic Web Fetch Max Uses'
        description={llmVndAntWebFetchMaxUses === undefined ? 'Default' : `Per step (${llmVndAntWebFetchMaxUses})`}
        disabled={llmVndAntWebFetchMaxUses === undefined}
        min={1} max={50} step={1}
        valueLabelDisplay={llmVndAntWebFetchMaxUses !== undefined ? 'auto' : 'off'}
        value={llmVndAntWebFetchMaxUses ?? 5}
        onChange={value => onChangeParameter({ llmVndAntWebFetchMaxUses: value })}
        startAdornment={
          <Tooltip arrow disableInteractive title={llmVndAntWebFetchMaxUses === undefined ? 'Enable limit' : 'Reset to default'}>
            <IconButton
              // size='sm'
              variant={llmVndAntWebFetchMaxUses === undefined ? 'soft' : 'plain'}
              onClick={() => {
                if (llmVndAntWebFetchMaxUses !== undefined) onRemoveParameter('llmVndAntWebFetchMaxUses');
                else onChangeParameter({ llmVndAntWebFetchMaxUses: 5 });
              }}
              sx={{ ml: 'auto', mr: 1 }}
            >
              <ClearIcon />
            </IconButton>
          </Tooltip>
        }
        sliderSx={{ maxWidth: 148 }}
      />
    </Box>}

    {showParam('llmVndAntWebDynamic') && (
      <FormSwitchControl
        title='Web Dynamic Filtering'
        description='Code-based web refinement'
        tooltip='Use dynamic filtering for search/fetch - more accurate, reduces tokens (Opus/Sonnet 4.6+, not ZDR-eligible)'
        disabled={llmVndAntWebSearch !== 'auto' && llmVndAntWebFetch !== 'auto'}
        checked={!!llmVndAntWebDynamic}
        onChange={checked => {
          if (!checked) onRemoveParameter('llmVndAntWebDynamic');
          else onChangeParameter({ llmVndAntWebDynamic: true });
        }}
      />
    )}

    {showParam('llmVndAntCodeSandbox') && (
      <FormSwitchControl
        title='Code Sandbox'
        description={llmVndAntSkills ? 'On (via Skills)' : 'Hosted-container sandbox'}
        tooltip='Run code in a server-side hosted-container sandbox for data analysis, file processing, and charts. Document Skills and programmatic tool calls enable this automatically. Can be combined with Web Search/Fetch (free when used together).'
        disabled={!!llmVndAntSkills} // Skills require the container, so it is implied-on and locked
        checked={!!llmVndAntCodeSandbox || !!llmVndAntSkills}
        onChange={checked => {
          if (!checked) onRemoveParameter('llmVndAntCodeSandbox');
          else onChangeParameter({ llmVndAntCodeSandbox: 'auto' });
        }}
      />
    )}

    {showParam('llmVndAntSkills') && (
      <AnthropicSkillsConfig llmVndAntSkills={llmVndAntSkills} onChangeParameter={onChangeParameter} onRemoveParameter={onRemoveParameter} />
    )}

    {/* Anthropic Fast Mode - currently hidden via parameterSpec.hidden */}
    {showParam('llmVndAntInfSpeed') && (
      <FormSwitchControl
        title='Fast Mode (Preview)'
        description={llmVndAntInfSpeed ? `Fast - ${antInfSpeedMult}x pricing ⚠️` : 'Standard (default)'}
        tooltip='Accelerated inference at premium pricing. Preview access may be required.'
        checked={llmVndAntInfSpeed !== undefined}
        onChange={(checked) => {
          if (!checked) onRemoveParameter('llmVndAntInfSpeed');
          else if (antInfSpeedTier) onChangeParameter({ llmVndAntInfSpeed: antInfSpeedTier });
        }}
      />
    )}


    {/* Gemini [effort, ... ] */}

    {showParam('llmVndDeepseekWebSearch') && (
      <FormSelectControl
        title='Web Search'
        tooltip='DeepSeek searches the web and cites its sources. With thinking on it works over several steps: it searches, opens pages and finds text in them. Next to tools of its own, a simpler search runs in its place: results, no citations.'
        value={llmVndDeepseekWebSearch ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value || value === 'off') onRemoveParameter('llmVndDeepseekWebSearch');
          else onChangeParameter({ llmVndDeepseekWebSearch: value });
        }}
        options={_deepseekWebSearchOptions}
      />
    )}

    {showParam('llmVndDeepseekReadUrl') && (
      <FormSelectControl
        title='Read URL'
        tooltip='DeepSeek reads the pages linked in your last message, up to 10. With thinking and Web Search both on, the search opens the links itself.'
        value={llmVndDeepseekReadUrl ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value || value === 'off') onRemoveParameter('llmVndDeepseekReadUrl');
          else onChangeParameter({ llmVndDeepseekReadUrl: value });
        }}
        options={_deepseekReadUrlOptions}
      />
    )}

    {showParam('llmVndGeminiThinkingBudget') && (
      <FormSliderControl
        title='Thinking Budget' ariaLabel='Gemini Thinking Token Budget'
        description={gemThinkingAuto ? 'Auto' : gemThinkingOff ? 'Thinking Off' : 'Tokens'}
        min={gemTBMinMax[0]} max={gemTBMinMax[1]} step={1024}
        valueLabelDisplay={(gemThinkingAuto || gemThinkingOff) ? 'off' : 'on'}
        value={llmVndGeminiThinkingBudget ?? [gemTBMinMax[0], gemTBMinMax[1]]}
        variant={gemThinkingAuto ? 'soft' : undefined}
        // disabled={gemThinkingAuto}
        onChange={value => onChangeParameter({ llmVndGeminiThinkingBudget: Array.isArray(value) ? (value[0] || value[1]) : value })}
        startAdornment={gemTBMinMax[0] === 0 && (
          <Tooltip arrow disableInteractive title={gemThinkingOff ? 'Thinking Off' : 'Disable Thinking'}>
            <IconButton
              variant={gemThinkingOff ? 'solid' : 'outlined'}
              // disabled={gemThinkingOff}
              onClick={() => onChangeParameter({ llmVndGeminiThinkingBudget: 0 })}
              sx={{ mr: 2 }}
            >
              {gemThinkingOff ? <ClearIcon sx={{ fontSize: 'lg' }} /> : <PowerSettingsNewIcon />}
            </IconButton>
          </Tooltip>
        )}
        endAdornment={
          <Tooltip arrow disableInteractive title={gemThinkingAuto ? 'Automatic Thinking (default)' : 'Auto Budget'}>
            <IconButton
              variant={gemThinkingAuto ? 'solid' : 'outlined'}
              // disabled={gemThinkingAuto}
              onClick={() => onRemoveParameter('llmVndGeminiThinkingBudget')}
              sx={{ ml: 2 }}
            >
              <AutoModeIcon sx={{ fontSize: 'xl' }} />
            </IconButton>
          </Tooltip>
        }
      />
    )}

    {/*{showParam('llmVndGeminiShowThoughts') && (*/}
    {/*  <FormSwitchControl*/}
    {/*    title='Show Reasoning'*/}
    {/*    description='Show chain of thoughts'*/}
    {/*    checked={!!llmVndGeminiShowThoughts}*/}
    {/*    onChange={checked => onChangeParameter({ llmVndGeminiShowThoughts: checked })}*/}
    {/*  />*/}
    {/*)}*/}

    {showParam('llmVndGeminiImageSize') && gemImageSizeOptions && (
      <FormSelectControl
        title='Image Size'
        tooltip='Controls the resolution of generated images'
        value={llmVndGeminiImageSize ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndGeminiImageSize');
          else onChangeParameter({ llmVndGeminiImageSize: value });
        }}
        options={gemImageSizeOptions}
      />
    )}

    {showParam('llmVndGeminiAspectRatio') && gemAspectRatioOptions && (
      <FormSelectControl
        title='Aspect Ratio'
        tooltip='Controls the aspect ratio of generated images'
        value={llmVndGeminiAspectRatio ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndGeminiAspectRatio');
          else onChangeParameter({ llmVndGeminiAspectRatio: value });
        }}
        options={gemAspectRatioOptions}
      />
    )}


    {showParam('llmVndGeminiGoogleSearch') && (
      <FormSelectControl
        title='Google Search'
        // tooltip='Enable Google Search grounding to ground responses in real-time web content. Optionally filter results by publication date.'
        value={llmVndGeminiGoogleSearch ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndGeminiGoogleSearch');
          else onChangeParameter({ llmVndGeminiGoogleSearch: value });
        }}
        options={_geminiGoogleSearchOptions}
      />
    )}

    {showParam('llmVndGeminiUrlContext') && (
      <FormSelectControl
        title='URL Context'
        tooltip='Read content from URLs independently of Google Search'
        value={llmVndGeminiUrlContext ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndGeminiUrlContext');
          else onChangeParameter({ llmVndGeminiUrlContext: value });
        }}
        options={_geminiUrlContextOptions}
      />
    )}

    {showParam('llmVndGeminiCodeExecution') && (
      <FormSelectControl
        title='Code Sandbox'
        tooltip='Enable automatic Python code generation and execution by the model'
        value={llmVndGeminiCodeExecution ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndGeminiCodeExecution');
          else onChangeParameter({ llmVndGeminiCodeExecution: value });
        }}
        options={_geminiCodeExecutionOptions}
      />
    )}

    {showParam('llmVndGeminiMediaResolution') && (
      <FormSelectControl
        title='Media Resolution'
        tooltip='Controls vision processing quality for multimodal inputs. Higher resolution improves text reading and detail identification but increases token usage.'
        value={llmVndGeminiMediaResolution ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndGeminiMediaResolution');
          else onChangeParameter({ llmVndGeminiMediaResolution: value });
        }}
        options={_geminiMediaResolutionOptions}
      />
    )}

    {showParam('llmVndGeminiAgentViz') && (
      <FormSelectControl
        title='Visualizations'
        tooltip='Charts and images in Deep Research reports. Disable for text-only output (helpful when merging multiple reports).'
        value={llmVndGeminiAgentViz ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndGeminiAgentViz');
          else onChangeParameter({ llmVndGeminiAgentViz: value });
        }}
        options={_geminiAgentVizOptions}
      />
    )}


    {/*{showParam('llmVndMoonshotWebSearch') && (*/}
    {/*  <FormSelectControl*/}
    {/*    title='Web Search'*/}
    {/*    tooltip='Enable Kimi $web_search builtin function for real-time web search. Costs $0.005 per search. Use kimi-k2-turbo-preview for dynamic context handling.'*/}
    {/*    value={llmVndMoonshotWebSearch ?? _UNSPECIFIED}*/}
    {/*    onChange={(value) => {*/}
    {/*      if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndMoonshotWebSearch');*/}
    {/*      else onChangeParameter({ llmVndMoonshotWebSearch: value });*/}
    {/*    }}*/}
    {/*    options={_moonshotWebSearchOptions}*/}
    {/*  />*/}
    {/*)}*/}


    {showParam('llmVndOaiWebSearchContext') && (
      <FormSelectControl
        title='Web Search'
        tooltip={oaiSkipSearchOnMinimalEffort ? 'Web search is not compatible with minimal reasoning effort' : 'Controls how much context is retrieved from the web (low = default for Perplexity, medium = default for OpenAI). For GPT-5 models, Default=OFF.'}
        disabled={oaiSkipSearchOnMinimalEffort}
        value={llmVndOaiWebSearchContext ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value)
            onRemoveParameter('llmVndOaiWebSearchContext');
          else
            onChangeParameter({ llmVndOaiWebSearchContext: value });
        }}
        options={oaiWebSearchOptions ?? _webSearchContextOptions}
      />
    )}

    {showParam('llmVndOaiWebSearchGeolocation') && (
      <FormSwitchControl
        title='Add User Location'
        description='Use approximate location for better search results'
        tooltip={oaiSkipSearchOnMinimalEffort ? 'Web search geolocation is not compatible with minimal reasoning effort' : 'When enabled, uses browser geolocation API to provide approximate location data to improve search results relevance'}
        disabled={oaiSkipSearchOnMinimalEffort}
        checked={!!llmVndOaiWebSearchGeolocation}
        onChange={checked => {
          if (!checked)
            onRemoveParameter('llmVndOaiWebSearchGeolocation');
          else {
            webGeolocationRequest().then((locationOrNull) => {
              if (locationOrNull)
                onChangeParameter({ llmVndOaiWebSearchGeolocation: true });
            });
          }
        }}
      />
    )}

    {showParam('llmVndOaiVerbosity') && (
      <FormSelectControl
        title='Verbosity'
        tooltip='Controls response length and detail level'
        value={llmVndOaiVerbosity ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value)
            onRemoveParameter('llmVndOaiVerbosity');
          else
            onChangeParameter({ llmVndOaiVerbosity: value });
        }}
        options={_verbosityOptions}
      />
    )}

    {showParam('llmVndOaiImageGeneration') && (
      <FormSelectControl
        title='Image Generation'
        tooltip='Configure image generation mode and quality'
        value={llmVndOaiImageGeneration ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value)
            onRemoveParameter('llmVndOaiImageGeneration');
          else
            onChangeParameter({ llmVndOaiImageGeneration: value });
        }}
        options={_imageGenerationOptions}
      />
    )}

    {showParam('llmVndOaiCodeInterpreter') && (
      <FormSelectControl
        title='Code Sandbox'
        tooltip='Enable Python code execution in a sandboxed container. Costs $0.03 per container (expires after 20 minutes of inactivity).'
        value={llmVndOaiCodeInterpreter ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value)
            onRemoveParameter('llmVndOaiCodeInterpreter');
          else
            onChangeParameter({ llmVndOaiCodeInterpreter: value });
        }}
        options={_oaiCodeInterpreterOptions}
      />
    )}

    {showParam('llmVndOaiRestoreMarkdown') && (
      <FormSwitchControl
        title='Restore Markdown'
        description='Enable markdown formatting'
        tooltip='o1 and o3 models in the API will avoid generating responses with markdown formatting. This option signals to the model to re-enable markdown formatting in the respons'
        checked={!!llmVndOaiRestoreMarkdown}
        onChange={checked => {
          if (!checked)
            onChangeParameter({ llmVndOaiRestoreMarkdown: false });
          else
            onChangeParameter({ llmVndOaiRestoreMarkdown: true });
        }}
      />
    )}

    {showParam('llmForceNoStream') && (
      <FormSwitchControl
        title='Disable Streaming'
        description='For unverified OpenAI orgs'
        tooltip='Disables streaming and reasoning summaries, which both require OpenAI organization verification. Enable if you get verification errors with GPT-5 models.'
        checked={!!llmForceNoStream}
        onChange={checked => {
          if (!checked)
            onRemoveParameter('llmForceNoStream');
          else
            onChangeParameter({ llmForceNoStream: true });
        }}
      />
    )}


    {showParam('llmVndPerplexitySearchMode') && (
      <FormSelectControl
        title='Search Mode'
        tooltip='Type of sources to prioritize in search results'
        value={llmVndPerplexitySearchMode ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value)
            onRemoveParameter('llmVndPerplexitySearchMode');
          else
            onChangeParameter({ llmVndPerplexitySearchMode: value });
        }}
        options={_perplexitySearchModeOptions}
      />
    )}

    {showParam('llmVndPerplexityDateFilter') && (
      <FormSelectControl
        title='Date Range'
        tooltip='Filter search results by publication date'
        value={llmVndPerplexityDateFilter ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value)
            onRemoveParameter('llmVndPerplexityDateFilter');
          else
            onChangeParameter({ llmVndPerplexityDateFilter: value });
        }}
        options={_perplexityDateFilterOptions}
      />
    )}


    {(showParam('llmVndOrtWebSearch') || showParam('llmVndOrtWebFetch')) && (
      <OpenRouterWebToolsConfig
        showAdvanced={showParam('llmVndOrtWebToolsAdvanced')}
        searchSpec={showParam('llmVndOrtWebSearch') ? modelParamSpec['llmVndOrtWebSearch'] : undefined}
        hasFetch={showParam('llmVndOrtWebFetch')}
        llmVndOrtWebSearch={llmVndOrtWebSearch}
        llmVndOrtWebFetch={llmVndOrtWebFetch}
        llmVndOrtWebToolsAdvanced={llmVndOrtWebToolsAdvanced}
        onChangeParameter={onChangeParameter}
        onRemoveParameter={onRemoveParameter}
      />
    )}


    {showParam('llmVndXaiCodeExecution') && (
      <FormSelectControl
        title='Code Sandbox'
        value={llmVndXaiCodeExecution ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value || value === 'off') onRemoveParameter('llmVndXaiCodeExecution');
          else onChangeParameter({ llmVndXaiCodeExecution: value });
        }}
        options={_xaiCodeExecutionOptions}
      />
    )}

    {showParam('llmVndXaiWebSearch') && (
      <FormSelectControl
        title='Web Search'
        value={llmVndXaiWebSearch ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value || value === 'off') onRemoveParameter('llmVndXaiWebSearch');
          else onChangeParameter({ llmVndXaiWebSearch: value });
        }}
        options={_xaiWebSearchOptions}
      />
    )}

    {showParam('llmVndXaiXSearch') && (
      <FormSelectControl
        title='X Search'
        value={llmVndXaiXSearch ?? 'off'}
        onChange={(value) => onChangeParameter({ llmVndXaiXSearch: value /* we don't remove because there's a default to this param, so we must user-override it */ })}
        options={_xaiXSearchOptions}
      />
    )}

    {showParam('llmVndXaiSearchInterval') && (
      <FormSelectControl
        title='X Search Period'
        disabled={llmVndXaiXSearch !== 'auto'}
        value={llmVndXaiSearchInterval ?? _UNSPECIFIED}
        onChange={(value) => {
          if (value === _UNSPECIFIED || !value) onRemoveParameter('llmVndXaiSearchInterval');
          else onChangeParameter({ llmVndXaiSearchInterval: value });
        }}
        options={_xaiSearchIntervalOptions}
      />
    )}

    {showParam('llmVndXaiXSearchHandles') && llmVndXaiXSearch === 'auto' && (
      <FormTextField
        autoCompleteId='xai-x-handles'
        title='X Search Handles'
        description='Optional filter'
        placeholder='@user1, @user2'
        value={llmVndXaiXSearchHandles ?? ''}
        onChange={(value) => {
          if (!value.trim()) onRemoveParameter('llmVndXaiXSearchHandles');
          else onChangeParameter({ llmVndXaiXSearchHandles: value });
        }}
        inputSx={{ maxWidth: 220 }}
      />
    )}

  </>;
}
