import * as React from 'react';
import TimeAgo from 'react-timeago';

import type { SxProps } from '@mui/joy/styles/types';
import { Avatar, Box } from '@mui/joy';
import Face6Icon from '@mui/icons-material/Face6';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActiveOutlined';
import SettingsSuggestIcon from '@mui/icons-material/SettingsSuggest';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';

import { SystemPurposeId, SystemPurposes } from '../../data';

import { llmsGetVendorIcon } from '~/modules/llms/components/LLMVendorIcon';
import { t2iIsPainterName } from '~/modules/t2i/vendors/vendors.painters';

import type { MetricsChatGenerateCost_Md } from '~/common/stores/metrics/metrics.chatgenerate';
import type { DMessage, DMessageGenerator, DMessageRole } from '~/common/stores/chat/chat.message';
import { messageOutcomeLabel } from '~/common/stores/chat/chat.message.outcome';
import type { UIComplexityMode } from '~/common/app.theme';
import { PhPaintBrush } from '~/common/components/icons/phosphor/PhPaintBrush';
import { animationColorRainbow } from '~/common/util/animUtils';
import { formatModelsCost } from '~/common/util/costUtils';
import { prettyDuration } from './timeUtils';


// configuration
export const ANIM_BUSY_TYPING = 'https://i.giphy.com/media/jJxaUysjzO9ri/giphy.webp';
const ANIM_BUSY_DOWNLOADING = 'https://i.giphy.com/26u6dIwIphLj8h10A.webp'; // hourglass: https://i.giphy.com/TFSxpAIYz5inJGuY8f.webp, small-lq: https://i.giphy.com/131tNuGktpXGhy.webp, floppy: https://i.giphy.com/RxR1KghIie2iI.webp
const ANIM_BUSY_PAINTING = 'https://i.giphy.com/media/5t9ujj9cMisyVjUZ0m/giphy.webp';
const ANIM_BUSY_THINKING = 'https://i.giphy.com/media/l44QzsOLXxcrigdgI/giphy.webp';


// Set --AGI-Avatar-size on a parent to override (defaults to 36px)
export const avatarIconSx = {
  borderRadius: 'sm',
  height: 'var(--AGI-Avatar-size, 36px)',
  width: 'var(--AGI-Avatar-size, 36px)',
} as const;

// const largerAvatarIconsSx = {
//   borderRadius: 'sm',
//   width: 48,
//   height: 48,
// };

const aixSkipBoxSx = {
  height: 'var(--AGI-Avatar-size, 36px)',
  width: 'var(--AGI-Avatar-size, 36px)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const aixSkipIconSx = {
  color: 'neutral.solidBg',
};

const tooltipSx: SxProps = {
  fontSize: 'sm',
  p: 1,
  display: 'grid',
  gap: 1,
};

const tooltipIconContainerSx: SxProps = {
  display: 'flex',
  alignItems: 'center',
  gap: 1,
};

const tooltipCreationTimeSx: SxProps = {
  fontSize: 'xs',
  color: 'text.tertiary',
};

function _isToday(timestamp: number): boolean {
  const now = new Date();
  const date = new Date(timestamp);
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
}

export const tooltipMetricsGridSx: SxProps = {
  // grid of 2 columns, the first fits the labels, the other expends with the values
  display: 'grid',
  gridTemplateColumns: 'auto 1fr',
  columnGap: 1,
  rowGap: 0.5,
};


/** Whole message background color, based on the message role and state. assistantColor: the outcome's palette key (messageOutcomeColor), undefined for none */
export function messageBackground(messageRole: DMessageRole | string, userCommand: 'draw' | 'react' | false, wasEdited: boolean, assistantColor: 'danger' | 'warning' | 'neutral' | undefined): string {
  switch (messageRole) {
    case 'user':
      return userCommand === 'draw' ? 'warning.softActiveBg'
        : userCommand === 'react' ? 'success.softHoverBg'
          : 'primary.plainHoverBg'; // was .background.level1
    case 'assistant':
      return assistantColor ? `${assistantColor}.softBg` : 'background.surface';
    case 'system':
      return wasEdited ? 'warning.softHoverBg' : 'neutral.softBg';
    default:
      return '#ff0000';
  }
}


/** Message avatar icon, based on the message role and state (e.g. notification pending, is generating, etc.) */
export function makeMessageAvatarIcon(
  uiComplexityMode: UIComplexityMode,
  messageRole: DMessageRole | string,
  messageGeneratorName: string | undefined,
  messagePurposeId: SystemPurposeId | string | undefined,
  messageIncomplete: boolean,
  messageFlagAixSkip: boolean,
  messageFlaxNotifyComplete: boolean,
  larger: boolean,
): React.JSX.Element {

  const nameOfRole =
    messageRole === 'user' ? 'You'
      : messageRole === 'assistant' ? 'Assistant'
        : 'System';

  // if skipped, just return the skip symbol
  if (messageFlagAixSkip)
    return <Box sx={aixSkipBoxSx}><VisibilityOffOutlinedIcon sx={aixSkipIconSx} /></Box>;

  // if pending a notification, return the busy icon
  if (messageFlaxNotifyComplete)
    return <Box sx={aixSkipBoxSx}><NotificationsActiveIcon sx={aixSkipIconSx} /></Box>;

  switch (messageRole) {
    case 'system':
      return <SettingsSuggestIcon sx={avatarIconSx} />;  // https://em-content.zobj.net/thumbs/120/apple/325/robot_1f916.png

    case 'user':
      return <Face6Icon sx={avatarIconSx} />;            // https://www.svgrepo.com/show/306500/openai.svg

    case 'assistant':
      const isDownload = messageGeneratorName === 'web';
      const isTextToImage = t2iIsPainterName(messageGeneratorName);
      const isReact = messageGeneratorName?.startsWith('react-');

      // Extra appearance
      if (uiComplexityMode === 'extra') {

        // Pending animations (larger too)
        if (messageIncomplete)
          return <Avatar
            variant='plain'
            alt={nameOfRole}
            src={isDownload ? ANIM_BUSY_DOWNLOADING
              : isTextToImage ? ANIM_BUSY_PAINTING
                : isReact ? ANIM_BUSY_THINKING
                  : ANIM_BUSY_TYPING}
            sx={avatarIconSx}
            // sx={larger ? largerAvatarIconsSx : avatarIconSx}
          />;

        // Purpose image (if present)
        const purposeImage = SystemPurposes[messagePurposeId as SystemPurposeId]?.imageUri ?? undefined;
        if (purposeImage)
          return <Avatar
            variant='plain'
            alt={nameOfRole}
            src={purposeImage}
            sx={avatarIconSx}
          />;

      }

      // mode: text-to-image
      if (isTextToImage)
        return <PhPaintBrush sx={!messageIncomplete ? avatarIconSx : {
          ...avatarIconSx,
          animation: `${animationColorRainbow} 1s linear infinite`,
        }} />;

      // TODO: llm symbol (if messageIncomplete)
      // if (messageIncomplete)

      // purpose symbol (if present)
      const symbol = SystemPurposes[messagePurposeId as SystemPurposeId]?.symbol;
      if (symbol)
        return <Box sx={{
          fontSize: '24px',
          textAlign: 'center',
          width: '100%',
          minWidth: 'var(--AGI-Avatar-size, 36px)',
          lineHeight: 'var(--AGI-Avatar-size, 36px)',
        }}>
          {symbol}
        </Box>;

      // default assistant avatar
      return <SmartToyOutlinedIcon sx={avatarIconSx} />; // https://mui.com/static/images/avatar/2.jpg
  }
  return <Avatar alt={nameOfRole} />;
}


/** Message avatar label and tooltip, based on the message generator and state */
export function useMessageAvatarLabel(
  messageParts: Pick<DMessage, 'generator' | 'pendingIncomplete' | 'created' | 'updated'> | undefined,
  complexity: UIComplexityMode,
): { label: React.ReactNode; tooltip: React.ReactNode } {

  // we do this for performance reasons, to only limit re-renders to these parts of the message
  const { generator, pendingIncomplete, created, updated } = messageParts || {};

  // OPTIMIZATION - THIS COULD BACKFIRE - THE ICON MAY NOT BE UPDATED AS OFTEN AS WE NEED
  // -> we will only trigger updates on: updated, pendingIncomplete changes, name changes
  // generator ref changes during streaming (new ref per update); we 'lag' behind it and
  // refresh this when other variables change
  const laggedGeneratorRef = React.useRef<DMessageGenerator | undefined>(undefined);
  laggedGeneratorRef.current = generator;
  const generatorName = generator?.name ?? '';
  // metrics ref changes only when token counts update (not every streaming tick), so depending on it
  // recomputes the memo when preliminary metrics arrive - without losing the per-update lag optimization
  const generatorMetrics = generator?.metrics;
  // `updated` changes on every streaming update and is shown only once the message is complete: while pending, the label
  // and tooltip keep their identity, so the memoized components taking them (the Beam ray controls) do not re-render
  const updatedWhenSettled = pendingIncomplete ? undefined : updated;

  return React.useMemo(() => {
    if (created === undefined) {
      return {
        label: 'unk-msg',
        tooltip: null,
      };
    }
    const generator = laggedGeneratorRef.current;
    if (!generator) {
      return {
        label: 'unk-model',
        tooltip: null,
      };
    }

    // incomplete: name + the "Thinking..." indicator, plus any preliminary metrics that already arrived (e.g. input tokens)
    const prettyName = prettyShortChatModelName(generatorName);
    if (pendingIncomplete) {
      const liveMetrics = generatorMetrics ? prettyMessageMetrics(generatorMetrics, complexity) : null;
      return {
        label: prettyName,
        tooltip: (!created || complexity === 'minimal') ? null : (
          <Box sx={tooltipSx}>
            <TimeAgo date={created} formatter={(value: number, unit: string, _suffix: string) => !value ? 'Thinking...' : `Thinking for ${value} ${unit}${value > 1 ? 's' : ''}...`} />
            {liveMetrics}
          </Box>
        ),
      };
    }

    // named generator: nothing else to do there
    if (generator.mgt === 'named')
      return {
        label: prettyName,
        tooltip: prettyName !== generator.name ? generator.name : null,
      };

    // aix generator: details galore
    const modelId = generator.aix?.mId ?? null;
    const vendorId = generator.aix?.vId ?? null;
    const VendorIcon = (vendorId && complexity !== 'minimal') ? llmsGetVendorIcon(vendorId) : null;
    const metrics = generator.metrics ? prettyMessageMetrics(generator.metrics, complexity) : null;
    const stopReason = generator.tokenStopReason ? prettyTokenStopReason(generator.tokenStopReason, complexity) : null;

    // aix label: in Extra mode, the routed infra provider (e.g. OpenRouter routing) shows inline - it explains
    // per-message cost/speed variance without opening the tooltip
    const infraLabel = complexity === 'extra' ? generator.providerInfraLabel : undefined;
    const showStopReason = !!stopReason && complexity !== 'minimal';

    // aix tooltip: more details
    return {
      label: (infraLabel || showStopReason) ? <>
        {prettyName}
        {infraLabel && <> <small>· via {infraLabel}</small></>}
        {showStopReason && <> <small>({stopReason})</small></>}
      </> : prettyName,
      tooltip: complexity === 'minimal' ? null : (
        <Box sx={tooltipSx}>
          {VendorIcon ? <Box sx={tooltipIconContainerSx}><VendorIcon />{generator.name}</Box> : <div>{generator.name}</div>}
          {generator.providerInfraLabel && <div>{vendorId} -&gt; via &lsquo;{generator.providerInfraLabel}&rsquo;</div>}
          {(modelId && complexity === 'extra') && <div>{modelId}</div>}
          {metrics && <div>{metrics}</div>}
          {stopReason && <div>{stopReason}</div>}
          {!!created && <Box sx={tooltipCreationTimeSx}>
            {(updatedWhenSettled && updatedWhenSettled !== created) ? 'Updated' : 'Created'}{' '}
            {_isToday(updatedWhenSettled || created) ? <TimeAgo date={updatedWhenSettled || created} /> : new Date(updatedWhenSettled || created).toLocaleString()}
          </Box>}
        </Box>
      ),
    };
  }, [complexity, created, generatorMetrics, generatorName, pendingIncomplete, updatedWhenSettled]);
}

/** Renders chat generation metrics as a grid. Exported for reuse in message info popup. */
export function prettyMessageMetrics(metrics: DMessageGenerator['metrics'], uiComplexityMode: UIComplexityMode): React.ReactNode {
  if (!metrics) return null;

  const showWaitingTime = metrics?.dtStart !== undefined && (uiComplexityMode === 'extra' || metrics.dtStart >= 10000);
  // no first-token mark (non-streaming): the end-to-end rate stands in, labeled
  const vTOutOverall = (metrics.vTOutInner === undefined && metrics.dtStart === undefined && metrics.TOut && metrics.dtAll)
    ? metrics.TOut / (metrics.dtAll / 1000) : undefined;
  const showSpeedSection = showWaitingTime || metrics?.vTOutInner !== undefined || vTOutOverall !== undefined;
  const showTimeSection = !!metrics?.dtAll;
  // stopped or failed: no vendor-terminated stream, so no dtAll; the client wall clock stands in, labeled
  const showWallTime = !showTimeSection && metrics?.TsR === 'aborted' && !!metrics?.dtWall;

  // the provider-reported (billed) cost is the headline when present; the price-table estimate demotes to a footnote
  const $cHeadline = metrics.$cReported ?? metrics.$c;
  const $cEstimated = (metrics.$cReported !== undefined && metrics.$c !== undefined) ? metrics.$c : undefined;
  const costCode = metrics.$code ? _prettyCostCode(metrics.$code, $cHeadline !== undefined) : null;
  // the multiplier is a fact about our own computation, so it sits on the estimate: the headline, unless a billed cost took its place
  const tierLabel = (metrics.$xPrice !== undefined && metrics.$xPrice !== 1) ? <> at <b>{metrics.$xPrice}x</b> tier</> : null;
  // cost by class, when cache or tools are in play
  const showCostByClass = metrics.$cCacheR !== undefined || metrics.$cCacheW !== undefined || metrics.$cTools !== undefined;
  // hosted tool calls: counts on their own row; priced only where the vendor bills per call (searches)
  const toolCountsAll: [count: number | undefined, one: string, many: string][] = [
    [metrics.nWebSearch, 'search', 'searches'],
    [metrics.nWebFetch, 'fetch', 'fetches'],
    [metrics.nCodeExec, 'code execution', 'code executions'],
  ];
  const toolCounts = toolCountsAll.filter((t): t is [number, string, string] => !!t[0]);

  return <Box sx={tooltipMetricsGridSx}>

    {/* Tokens */}
    {metrics?.TIn !== undefined && <div>Tokens:</div>}
    {metrics?.TIn !== undefined && <div>
      {' '}<b>{metrics.TIn?.toLocaleString() || ''}</b> in
      {metrics.TCacheRead !== undefined && <>{' · '}<b>{metrics.TCacheRead?.toLocaleString() || ''}</b> read</>}
      {metrics.TCacheWrite !== undefined && <>{' · '}<b>{metrics.TCacheWrite?.toLocaleString() || ''}</b> wrote</>}
      {', '}<b>{metrics.TOut?.toLocaleString() || ''}</b> out
      {metrics.TOutR !== undefined && <> (<b>{metrics.TOutR?.toLocaleString() || ''}</b> for reasoning)</>}
      {/*{metrics.TOutA !== undefined && <> (<b>{metrics.TOutA?.toLocaleString() || ''}</b> for audio)</>}*/}
    </div>}

    {/* Tools */}
    {toolCounts.length > 0 && <div>Tools:</div>}
    {toolCounts.length > 0 && <div>
      {' '}{toolCounts.map(([n, one, many], i) => <React.Fragment key={one}>{i > 0 && ' · '}<b>{n.toLocaleString()}</b> {n === 1 ? one : many}</React.Fragment>)}
    </div>}

    {/* Timings */}
    {showSpeedSection && <div>Speed:</div>}
    {showSpeedSection && <div>
      {!!metrics.vTOutInner && <>~<b>{(Math.round(metrics.vTOutInner * 10) / 10).toLocaleString() || ''}</b> tok/s</>}
      {/* non-streaming: TOut / dtAll, mutually exclusive with vTOutInner and the wait */}
      {vTOutOverall !== undefined && <>~<b>{(Math.round(vTOutOverall * 10) / 10).toLocaleString()}</b> tok/s <span style={{ opacity: 0.5 }}>overall</span></>}
      {showWaitingTime && (<span style={{ opacity: 0.5 }}>
        {metrics.vTOutInner !== undefined && ' · '}
        <span>{prettyDuration(metrics.dtStart!, true)}</span> wait
      </span>)}
    </div>}

    {/* Costs */}
    {$cHeadline !== undefined && <div>Costs:</div>}
    {$cHeadline !== undefined && <div>
      <b>{formatModelsCost($cHeadline / 100)}</b>
      {metrics.$cdCache !== undefined && <>
        {' '}<small>(
        {metrics.$cdCache > 0
          ? <>cache savings: <b>{formatModelsCost(metrics.$cdCache / 100)}</b></>
          : <>cache surcharge: <b>{formatModelsCost(-metrics.$cdCache / 100)}</b></>
        })</small>
      </>}
      {$cEstimated === undefined && tierLabel}
    </div>}
    {showCostByClass && <div></div>}
    {showCostByClass && <div>
      <small>
        {metrics.$cIn !== undefined && <>in {formatModelsCost(metrics.$cIn / 100)}</>}
        {metrics.$cCacheR !== undefined && <>{' · '}read {formatModelsCost(metrics.$cCacheR / 100)}</>}
        {metrics.$cCacheW !== undefined && <>{' · '}wrote {formatModelsCost(metrics.$cCacheW / 100)}</>}
        {metrics.$cOut !== undefined && <>{' · '}out {formatModelsCost(metrics.$cOut / 100)}</>}
        {metrics.$cTools !== undefined && <>{' · '}tools {formatModelsCost(metrics.$cTools / 100)}</>}
      </small>
    </div>}
    {/* Add the local price-table estimate underneath, when the headline is the billed cost */}
    {$cEstimated !== undefined && <div></div>}
    {$cEstimated !== undefined && <div>
      <small>estimated: {formatModelsCost($cEstimated / 100)}</small>{tierLabel}
    </div>}
    {/* Add the cost 'code' underneath, if any */}
    {costCode && <div>{$cHeadline !== undefined ? '' : 'Costs:'}</div>}
    {costCode && <div><em>{costCode}</em></div>}

    {/* Time */}
    {showTimeSection && <div>Time:</div>}
    {showWallTime && <div>Wall time:</div>}
    {showTimeSection && <div><b>{prettyDuration(metrics.dtAll!, true)}</b></div>}
    {showWallTime && <div><b>{prettyDuration(metrics.dtWall!, true)}</b> <span style={{ opacity: 0.5 }}>until stop</span></div>}
  </Box>;
}

function _prettyCostCode(code: MetricsChatGenerateCost_Md['$code'], hasCost: boolean): string | null {
  if (!code) return null;
  switch (code) {
    case 'free':
      return 'Free';
    case 'no-tokens':
      return 'Usage not reported by the provider';
    case 'no-pricing':
      return 'Model pricing not available';
    case 'partial-msg':
      // stopped or failed: some vendors report usage only at the end, so there may be no cost to show
      return hasCost ? 'Incomplete Message - Partial Cost' : 'Ended before usage was reported';
    case 'partial-price':
      return 'Model pricing is incomplete';
  }
}

export function prettyTokenStopReason(reason: DMessageGenerator['tokenStopReason'], complexity: UIComplexityMode): string | null {
  if (!reason) return null;
  switch (reason) {
    case 'client-abort':
      return complexity !== 'minimal' ? messageOutcomeLabel('aborted') : '';
    case 'filter':
      return 'Filtered';
    case 'issue':
      return complexity === 'extra' ? 'Error' : '';
    case 'out-of-tokens':
      return messageOutcomeLabel('truncated');
    default:
      const _exhaustiveCheck: never = reason;
      return null;
  }
}


const oaiORegex = /gpt-[3-9](?:o|\.\d+)?(?:-|$)|gpt-audio|o[1345]-|osb-|chatgpt-[45]o?|gpt-5-chat|computer-use-/;
const bedrockRegionRegex = /^(?:apac|au|ca|eu|global|in|jp|us|us-gov)\.(?=[a-z\d]+\.)/; // 'us.' of an inference profile, before the provider
const geminiRegex = /gemini-|gemma-|learnlm-|deep-research-|antigravity-|nano-banana-/;
// families that many hosts serve, matched on the name after the host's path; 'muse-' without a path has its own rule
const openFamilyRegex = /^(?:deepseek-(?:v[4-9]|flash)|glm-|hy\d|inkling|k\d|kimi-|laguna-|ling-\d|macaron-|mimo-|minimax-|muse-|(?:nvidia-)?nemotron-|qwen|step-\d|codestral|devstral-|magistral-|ministral-|mistral-(?!large)|voxtral-|sonar$)/i;


/** Pretty name for a chat model ID - VERY HARDCODED - shall use the Avatar Label-style code instead */
export function prettyShortChatModelName(model: string | undefined): string {
  if (!model) return '';

  // TODO: fully reform this function to be using information from the DLLM, rather than this manual mapping

  // Variant ids ('base::variant', see LLMS_VARIANT_SEPARATOR) - any vendor: prettify the base alone, then re-append the variant
  const variantIndex = model.indexOf('::');
  if (variantIndex !== -1) {
    // const variant = model.slice(variantIndex + 2);
    return prettyShortChatModelName(model.slice(0, variantIndex));
    // we decide to not show the variantm, since the model will be overwritten by the real returned model anyways, and so we skip it for this first second..
    // + (' ' + variant.split('-').map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' '));
  }

  // [OpenRouter] ':free' and ':tee' (confidential computing) twins of 'creator/model' - the families below do not match with a suffix
  const openRouterTwin = model.match(/^(.+\/.+):(free|tee)$/);
  if (openRouterTwin)
    return `${prettyShortChatModelName(openRouterTwin[1])} ${openRouterTwin[2] === 'tee' ? '(TEE)' : '(free)'}`;

  // [Gemini / Google] short-circuit canonical 'models/' prefix before OpenAI regex, to avoid substring collisions (e.g. '-computer-use-' in 'models/gemini-2.5-computer-use-...')
  if (model.startsWith('models/'))
    return _prettyGeminiModelName(model.slice(7));

  // [OpenAI]
  let prefixIndex = model.search(oaiORegex);
  if (prefixIndex !== -1) {
    let cutModel = prefixIndex === -1 ? model : model.slice(prefixIndex);
    // remove version: cut before the '-202..' if present
    const versionIndex = cutModel.search(/-20\d{2}/);
    if (versionIndex !== -1) cutModel = cutModel.slice(0, versionIndex);
    return cutModel
      .replace('chatgpt-', 'ChatGPT_')
      .replace('gpt-5-chat-', 'ChatGPT-5 ')
      .replace('gpt-audio', 'GPT Audio')
      .replace('gpt-', 'GPT_')
      .replace('osb-', 'OSB_')
      // feature variants
      .replace('-audio', ' Audio')
      .replace('-realtime-preview', ' Realtime')
      .replace('-realtime', ' Realtime')
      .replace('-search-preview', ' Search')
      .replace('-search', ' Search')
      .replace('-deep-research', ' Deep Research')
      .replace('-tts', ' TTS')
      .replace('-turbo', ' Turbo')
      // price variants
      .replace('-pro', ' Pro')
      .replace('-preview', ' (preview)')
      // GPT-5.6+ capability tiers
      .replace('-astra', ' Astra')
      .replace('-sol', ' Sol')
      .replace('-terra', ' Terra')
      .replace('-luna', ' Luna')
      // .replace('-latest', ' latest') // covered by catch-all
      // size (covered by catch-all)
      // .replace('-mini', ' mini')
      // .replace('-micro', ' micro')
      // .replace('-nano', ' nano')
      // catch-all
      .replaceAll('-', ' ')
      .replaceAll('_', '-');
  }
  if (model === 'chat-latest' || model === 'gpt-chat-latest') return 'ChatGPT Instant';
  // [LocalAI?]
  if (model.endsWith('.bin')) return model.slice(0, -4);
  // [Open-weight families] on their own vendor and on every host; ':' is Ollama's, below
  const hostedName = model.slice(model.lastIndexOf('/') + 1)
    .replace(bedrockRegionRegex, '')
    .replace(/^(?:alibaba-|zai-|(?:moonshotai|qwen|zai)\.)/, '');
  if (openFamilyRegex.test(hostedName) && !model.includes(':') && !model.startsWith('muse-'))
    return _prettyOpenFamilyModelName(hostedName);
  // [Amazon] 'global.amazon.ergo-1.0'
  if (hostedName.startsWith('amazon.ergo-')) return hostedName.replace('amazon.ergo-', 'Ergo ');
  // [Anthropic]
  const prettyAnthropic = _prettyAnthropicModelName(model);
  if (prettyAnthropic) return prettyAnthropic;
  // [Gemini / Google] fallback regex path (e.g. openrouter 'google/gemini-...' form); canonical 'models/' path is handled earlier
  prefixIndex = model.search(geminiRegex);
  if (prefixIndex !== -1)
    return _prettyGeminiModelName(model.slice(prefixIndex));
  // [Deepseek]
  if (model.includes('deepseek-')) {
    // start past the last /, if any
    const lastSlashIndex = model.lastIndexOf('/');
    const modelName = lastSlashIndex === -1 ? model : model.slice(lastSlashIndex + 1);
    return modelName
      // map these for each release
      .replace('-reasoner', ' 3.2 Reasoner')
      .replace('-chat', ' 3.2 Chat')
      .replace('-v3', ' 3')
      // default replacements
      .replace('deepseek', 'Deepseek')
      .replace('speciale', 'Speciale').replace('@', ' ')
      .replaceAll('-', ' ')
      .trim();
  }
  // [LM Studio]
  if (model.startsWith('C:\\') || model.startsWith('D:\\'))
    return _prettyLMStudioFileModelName(model).replace('.gguf', '');
  // [Mistral]
  if (model.includes('mistral-large')) return 'Mistral Large';
  // [Ollama]
  if (model.includes(':'))
    return model.replace(':latest', '').replaceAll(':', ' ');
  // [Perplexity]
  if (model.includes('sonar-')) {
    // capitalize each component of the name, e.g. 'sonar-pro' -> 'Sonar Pro'
    return model.split('-').map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
  }
  // [xAI]
  if (model.includes('grok-')) {
    if (['grok-code', 'grok-build', 'grok-4', 'grok-3', 'grok-2'].some(m => model.includes(m))) {
      return model
        .replace(bedrockRegionRegex, '')
        .replace(/^xai\./, '')
        .replace('xai-', '')
        .replace('-beta', '')
        .replace('-non-reasoning', '')
        .split('-').map(s => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
    }
    if (model.includes('grok-beta')) return 'Grok Beta';
    if (model.includes('grok-vision-beta')) return 'Grok Vision Beta';
  }
  // [OpenAI OSS] gpt-oss family (shared across Cerebras/Groq/etc.) - the OpenAI regex above only matches gpt-[3-6]
  if (model.includes('gpt-oss')) {
    return model.slice(model.indexOf('gpt-oss'))
      .replace('gpt-oss', 'GPT OSS')
      .replace('-safeguard', ' Safeguard')
      .replaceAll('-', ' ')
      .replace(/(\d+)b\b/i, '$1B'); // '120b' -> '120B'
  }
  // [Cohere] Command / Aya / North families - guarded on Cohere-exclusive shapes (command-a/-r, not bare 'command-'
  // which is a generic word; c4ai/aya/north-mini/north-small-translate/tiny-aya are Cohere-only) + the 'cohere/' aggregator form.
  if (model.startsWith('command-a') || model.startsWith('command-r') || model.startsWith('c4ai-') || model.startsWith('north-mini') || model.startsWith('north-small-translate') || model.startsWith('tiny-aya') || model.startsWith('cohere/') || model.startsWith('cohere-')) {
    return model
      .replace(/^cohere[/-]/, '')                // strip aggregator prefix (e.g. openrouter 'cohere/...')
      .replace(/-\d{2}-20\d{2}$/, '')            // strip -MM-YYYY snapshot date (e.g. -05-2026)
      .replace(/north-mini-code-1[.-]0/, 'North Mini Code')
      .replace(/north-small-translate-1[.-]0/, 'North Small Translate')
      .replace('c4ai-', '')                      // Aya research prefix
      .replace('command-r-plus', 'Command R+')
      .replace('command-r7b', 'Command R7B')
      .replace('command-a', 'Command A')
      .replace('command-r', 'Command R')
      .replace('aya-expanse', 'Aya Expanse')
      .replace('aya-vision', 'Aya Vision')
      .replace('tiny-aya', 'Tiny Aya')
      .replace(/\b(\d+)b\b/i, '$1B')             // 32b -> 32B
      .split('-').map(s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s).join(' ')
      .trim();
  }
  // [Sakana.ai] fugu, fugu-ultra, fugu-ultra-v2.0 / -20260615, fugu-max-v1.0 (service prefix already stripped by the auto-label heuristic)
  if (model === 'fugu' || model.startsWith('fugu-') || model.startsWith('sakana-namazu')) {
    return model
      .replace(/-20\d{6}$/, '') // strip dated snapshot suffix (e.g. -20260615)
      .split('-').map(s => /^v\d/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1)).join(' '); // keep version tokens as-is (v1.1, not V1.1)
  }
  // [Meta AI] muse-spark-1.3, muse-spark-1.3-contributor, muse-image-1.0 (service prefix already stripped by the auto-label heuristic)
  if (model.startsWith('muse-')) {
    return model
      .replace(/-contributor$/, ' (Contributor)')
      .split('-').map(s => /^\d/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1)).join(' '); // keep version tokens as-is (1.3)
  }
  // [FireworksAI]
  if (model.includes('accounts/')) {
    const index = model.indexOf('accounts/');
    const subStr = model.slice(index + 9);
    return subStr.replaceAll('/models/', ' · ').replaceAll(/[_-]/g, ' ');
  }
  return model;
}

/** 'qwen3.8-27b' -> 'Qwen3.8 27B', 'kimi-k3p1-pro' -> 'Kimi K3.1 Pro', 'nemotron-3-ultra-550b-a55b' -> 'Nemotron 3 Ultra 550B' */
function _prettyOpenFamilyModelName(name: string): string {
  const brands: Record<string, string> = { airx: 'AirX', deepseek: 'DeepSeek', flashx: 'FlashX', glm: 'GLM', mimo: 'MiMo', minimax: 'MiniMax', ocr: 'OCR', vl: 'VL', xs: 'XS' };
  return name
    .replace(/(\d)p(\d)/g, '$1.$2') // Fireworks writes 3.1 as 3p1
    .replace(/(^|-)(v?\d)-0(?=-|$)/, '$1$2') // Mistral writes 5 as 5-0
    .replace(/(^|-)(v?\d)-(\d)(?=-|$)/, '$1$2.$3') // and 5.3 as 5-3
    .replace(/^nvidia-/i, '')
    .replace(/^k(?=\d)/i, 'kimi-k')
    .replace(/-a\d+b(?=-|$)/i, '') // active parameters, next to the total
    .replace(/-(?:instruct|latest)$/i, '')
    .split('-')
    .map(word => brands[word.toLowerCase()]
      ?? (/^(?:[ekmv]?\d[\d.]*[bktv]?|(?:nv)?fp\d+)$/i.test(word) ? word.toUpperCase() // sizes and versions: 27b, 256k, k3.1, v4, e4b
        : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join(' ')
    .replace(/^GLM (?=\d)/, 'GLM-');
}

function _prettyGeminiModelName(cutModel: string): string {
  // strip stable numeric revision suffix: '-001', '-002', ...
  cutModel = cutModel.replace(/-00\d$/, '');
  // date suffix: try '-MM-YYYY$' first (e.g. '-04-2026' -> '(2026-04)'), then '-MM-YY$' (e.g. '-05-15' -> '05-15')
  let datePattern = '';
  const longDateMatch = cutModel.match(/-(\d{2})-(\d{4})$/);
  if (longDateMatch) {
    datePattern = ` (${longDateMatch[2]}-${longDateMatch[1]})`;
    cutModel = cutModel.slice(0, -longDateMatch[0].length);
  } else {
    const shortDateMatch = cutModel.match(/-(\d{2}-\d{2})$/);
    if (shortDateMatch) {
      datePattern = ' ' + shortDateMatch[1];
      cutModel = cutModel.slice(0, -shortDateMatch[0].length);
    }
  }
  const geminiName = cutModel
    // commercial aliases (applied before separator normalization)
    .replace('gemini-3-pro-image', 'Nano Banana Pro')
    .replace('gemini-2.5-flash-image', 'Nano Banana')
    // root changes
    .replace('non-thinking', '') // NOTE: this is our variant, injected in gemini.models.ts
    .replaceAll('-', ' ')
    // products
    .replace('gemini', 'Gemini')
    .replace('gemma', 'Gemma')
    .replace('learnlm', 'LearnLM')
    .replace('deep research', 'Deep Research')
    .replace('antigravity', 'Antigravity')
    .replace('nano banana', 'Nano Banana')
    .replace('omni', 'Omni')
    // size/price variants
    .replace('pro', 'Pro')
    .replace('flash', 'Flash')
    .replace('max', 'Max')
    .replace('lite', 'Lite')
    .replace('argon', 'Argon') // Gemini 4 tier name
    .replace('carbon', 'Carbon')
    .replace('hydrogen', 'Hydrogen')
    .replace('helium', 'Helium')
    .replace('neon', 'Neon')
    .replace(/(\d)b\b/g, '$1B') // size token: '31b' -> '31B' (e.g. Gemma 4 31B)
    // feature variants
    .replace('robotics er', 'Robotics')
    .replace('computer use', 'Computer Use')
    .replace('generation', 'Gen')
    .replace('image', 'Image')
    .replace('tts', 'TTS')
    .replace('thinking', 'Thinking')
    .replace('preview', '')
    .replace('experimental', 'exp')
    .replace('exp', '(exp)')
    // collapse extra whitespace left by removals
    .replace(/\s+/g, ' ')
    .trim();
  return geminiName + datePattern;
}

function _prettyAnthropicModelName(modelId: string): string | null {
  if (!modelId.includes('claude-')) return null;

  // extract version as N.M (e.g. `-4-7` -> 4.7, `-4-` -> 4); `[-.]` also reads OpenRouter's dotted ids (`-5.1`); (?!\d) guards against date digits
  const m = modelId.match(/-(\d)(?:[-.](\d)(?!\d))?/);
  const version = m ? (m[2] ? `${m[1]}.${m[2]}` : m[1]) : '?';

  if (modelId.includes('-fable')) return `Claude Fable ${version}`;
  if (modelId.includes('-mythos')) return modelId.includes('-preview') ? 'Claude Mythos Preview' : `Claude Mythos ${version}`;
  if (modelId.includes('-opus')) return `Claude Opus ${version}`;
  if (modelId.includes('-sonnet')) return `Claude Sonnet ${version}`;
  if (modelId.includes('-haiku')) return `Claude Haiku ${version}`;

  return `Claude ${version}`;
}

function _prettyLMStudioFileModelName(filePath: string): string {
  const normalizedPath = filePath.replace(/\\/g, '/');
  return normalizedPath.split('/').pop() || '';
}
