import * as React from 'react';

import type { SxProps } from '@mui/joy/styles/types';
import { Box, Chip, ChipDelete, ColorPaletteProp, Divider, Tooltip } from '@mui/joy';
import BrushRoundedIcon from '@mui/icons-material/BrushRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import ClearAllIcon from '@mui/icons-material/ClearAll';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CodeIcon from '@mui/icons-material/Code';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import WarningRoundedIcon from '@mui/icons-material/WarningRounded';
import PauseRoundedIcon from '@mui/icons-material/PauseRounded';
import RepeatIcon from '@mui/icons-material/Repeat';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';

import { BlocksContainer } from '~/modules/blocks/BlocksContainers';
import { TooltipOutlined } from '~/common/components/TooltipOutlined';
import { RenderCodeMemo } from '~/modules/blocks/code/RenderCode';
import { ScaledTextBlockRenderer } from '~/modules/blocks/ScaledTextBlockRenderer';
import { useVertexLinksForDisplay } from '~/modules/google/useVertexLinksForDisplay';

import type { DMessageFragmentId, DVoidPlaceholderMOp, DVoidPlaceholderPart } from '~/common/stores/chat/chat.fragments';
import { DataStreamViz } from '~/common/components/DataStreamViz';
import { adjustContentScaling, ContentScaling, themeScalingMap } from '~/common/app.theme';
import { animationSpinHalfPause } from '~/common/util/animUtils';
import { prettyDuration } from '~/common/util/timeUtils';


// configuration
const DATASTREAM_VISUALIZATION_DELAY = Math.round(2 * Math.PI * 1000);
const MODELOP_TIMEOUT_DELAY = 5; // seconds
const MODELOP_TIMEOUT_LIMIT = 7 * 24 * 60 * 60; // seconds - 1 week for long ops, such as Gemini Deep Research

const modelOperationConfig: Record<DVoidPlaceholderMOp['mot'], { Icon: React.ElementType, color: ColorPaletteProp }> = {
  'search-web': { Icon: SearchRoundedIcon, color: 'neutral' },
  'gen-image': { Icon: BrushRoundedIcon, color: 'success' },
  'code-exec': { Icon: CodeIcon, color: 'primary' },
} as const;

const _styles = {
  followUpChip: {
    px: 1.5,
    py: 0.375,
    my: '1px', // to not crop the outline on mobile, or on beam
    outline: '1px solid',
    outlineColor: 'primary.solidBg', // .outlinedBorder
    boxShadow: `1px 2px 4px -3px var(--joy-palette-primary-solidBg)`,

    // wrap text if needed - introduced for retry error messages
    whiteSpace: 'normal',
    wordBreak: 'break-word',
  },

  followUpChipIcon: {
    fontSize: '1rem',
    mr: 0.5,
    animation: `${animationSpinHalfPause} 2s ease-in-out infinite`,
  },

  noticeChip: {
    my: '1px',
    pl: 1.5,
    pr: 1.75,
    minHeight: '1.5rem', // similar parts, modelOps and paired tools, are 1.75rem
    gap: 1,
    color: 'text.tertiary',
    whiteSpace: 'normal',
    wordBreak: 'break-word',
  },
  noticeChipWarn: {
    my: '1px',
    pl: 1.5,
    pr: 1.75,
    minHeight: '1.5rem',
    gap: 1,
    whiteSpace: 'normal',
    wordBreak: 'break-word',
  },

  dividerChip: {
    my: 1,
    pl: 1.5,
    pr: 1.75,
    minHeight: '1.5rem',
    gap: 1,
    color: 'text.tertiary',
    whiteSpace: 'nowrap',
  },
  dividerCode: {
    fontFamily: 'code',
  },
  dividerDetail: {
    maxWidth: 720,
    color: 'text.primary',
    fontSize: 'xs',
  },

  noticeDetail: {
    maxWidth: '32rem',
    display: 'grid',
    gap: 1.25,
    lineHeight: 'md',
  },
  noticeDetailBullet: {
    display: 'flex',
    gap: 0.75,
    pl: 0.5,
  },
  noticeDetailExcerpt: {
    color: 'text.tertiary',
    fontStyle: 'italic',
  },

  opList: {
    display: 'flex',
    flexDirection: 'column',
  },

  opChipTooltip: {
    borderRadius: 'xs',
    boxShadow: 'md',
    fontSize: 'xs',
    whiteSpace: 'pre-wrap',
    maxWidth: '96vw',
    p: 2,
  },
  opChip: {
    maxWidth: '100%', // fundamental for the ellipsize to work
    // width: '100%', // would have way less 'jumpy-ness'
    minWidth: 100, // safety floor, constant across active/done states
    // fontWeight: 500,
    minHeight: '1.75rem',
    pl: 1.5,
    pr: 1.75,
    boxShadow: 'inset 1px 1px 4px -2px rgba(0, 0, 0, 0.2)',
    transition: 'all 0.2s ease',
    '& .MuiChip-startDecorator': {
      marginRight: '0.5em',
    },
  },
  opChipDone: {
    boxShadow: undefined, // reset
    color: 'text.tertiary',
    background: 'transparent',
    // done chips are rendered in 'plain' only, so the following works, otherwise it would remove the bg even in 'soft' for instance
    '& > button': {
      background: 'transparent',
    },
  },
} as const satisfies Record<string, SxProps>;


// --- Render Follow-Up ---

function RenderChipFollowUp(props: {
  text: string
}) {
  return (
    <Chip
      size='sm'
      color='primary'
      variant='soft'
      sx={_styles.followUpChip}
      startDecorator={<HourglassEmptyIcon sx={_styles.followUpChipIcon} />}
    >
      {props.text}
    </Chip>
  )
}


// --- Render Notice ---

function RenderChipNotice({ text, detail, warn, fragmentId, onFragmentDelete }: {
  text: string,
  detail?: string, // shown on hover
  warn?: boolean, // the sender judged the notice unexpected: warning color and icon
  fragmentId: DMessageFragmentId,
  onFragmentDelete?: (fragmentId: DMessageFragmentId) => void,
}) {
  const chip = (
    <Chip
      size='sm'
      color={warn ? 'warning' : undefined}
      variant={warn ? 'soft' : undefined}
      startDecorator={warn ? <WarningRoundedIcon /> : <InfoOutlinedIcon />}
      endDecorator={!onFragmentDelete ? undefined : <ChipDelete onDelete={() => onFragmentDelete(fragmentId)} />}
      sx={warn ? _styles.noticeChipWarn : _styles.noticeChip}
    >
      {text}
    </Chip>
  );
  return !detail ? chip : <Tooltip title={<RenderNoticeDetail detail={detail} />} variant='outlined' placement='top' arrow sx={_styles.opChipTooltip}>{chip}</Tooltip>;
}

/** Notice detail, a markdown subset composed by the sender: blank lines split paragraphs, '- ' starts a bullet, inline **label**, *excerpt* and `code` */
function RenderNoticeDetail({ detail }: { detail: string }) {
  return (
    <Box sx={_styles.noticeDetail}>
      {detail.split('\n\n').map((paragraph, i) => (
        <div key={i}>
          {paragraph.split('\n').map((line, j) => !line.startsWith('- ')
            ? <div key={j}>{_renderNoticeInline(line)}</div>
            : <Box key={j} sx={_styles.noticeDetailBullet}><span>•</span><span>{_renderNoticeInline(line.slice(2))}</span></Box>,
          )}
        </div>
      ))}
    </Box>
  );
}

function _renderNoticeInline(text: string): React.ReactNode[] {
  // the capture group keeps the markers at the odd indices
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/).map((segment, i) =>
    !(i % 2) ? segment
      : segment.startsWith('**') ? <b key={i}>{segment.slice(2, -2)}</b>
        : segment.startsWith('*') ? <Box key={i} component='span' sx={_styles.noticeDetailExcerpt}>{segment.slice(1, -1)}</Box>
          : <Box key={i} component='span' sx={_styles.dividerCode}>{segment.slice(1, -1)}</Box>,
  );
}

/** Flow divider: the generation continued in a new upstream request here (e.g. Anthropic `pause_turn`); `code` spans in the text render monospaced */
function RenderDividerNotice({ text, detail }: { text: string, detail?: string }) {
  const chip = (
    <Chip size='sm' startDecorator={<PauseRoundedIcon />} sx={_styles.dividerChip}>
      {text.split('`').map((segment, i) => i % 2 ? <Box key={i} component='span' sx={_styles.dividerCode}>{segment}</Box> : segment)}
    </Chip>
  );
  const detailLines = detail?.split('\n');
  return (
    <Divider>
      {!detailLines ? chip : (
        <TooltipOutlined size='lg' color='success' enableInteractive title={<Box sx={_styles.dividerDetail}>{detailLines.map((line, i) => <div key={i}>{line}</div>)}</Box>}>
          {chip}
        </TooltipOutlined>
      )}
    </Divider>
  );
}


// --- Render AIX Control ---

function RenderChipAixControl({ aixControl, text }: {
  text: string,
  aixControl: Exclude<DVoidPlaceholderPart['aixControl'], undefined>, // DVoidPlaceholderAixControlRetry
}) {

  // derived
  let startText: number | string | undefined;
  let color: ColorPaletteProp;
  let Icon: React.ElementType | undefined;
  if (aixControl.ctl === 'ac-info')
    color = 'primary';
  else if (aixControl.ctl === 'ec-retry') {
    const { rCalm, rCauseConn, rCauseHttp, rScope } = aixControl;
    // calm (from the retry profile): an expected condition, e.g. a busy best-effort tier - the icon instead of a cause, and the color of connection retries
    startText = rCalm ? undefined : rCauseHttp || rCauseConn || rScope;
    // a retry that is over ('Gave up after N attempts', 'Stopped at attempt N') is history beside the record that says
    // what failed: neutral. Pending is read off the text, as the reassembler does when it rewrites it at the end
    const pending = text.includes('Retrying ');
    color = !pending ? 'neutral'
      : rCalm ? 'primary'
        : rScope === 'srv-dispatch' ? 'primary'
          : rScope === 'srv-op' ? 'warning'
            : 'danger';
    Icon = RepeatIcon;
  } else
    color = 'danger';

  return (
    <Chip
      size='sm'
      color={color}
      variant='soft'
      startDecorator={startText ? <div style={{ opacity: 0.75, textWrap: 'nowrap' }}>{startText}</div> : Icon ? <Icon style={{ opacity: 0.75 }} /> : undefined}
      sx={{
        gap: 1.5,
        px: 1.5,
        py: 0.375,
        my: '1px', // to not crop the outline on mobile, or on beam
        boxShadow: `inset 1px 2px 2px -1px var(--joy-palette-${color}-outlinedBorder)`,
        // outline: `1px solid var(--joy-palette-${color}-outlinedBorder)`,
        // wrap text if needed - introduced for retry error messages
        whiteSpace: 'normal',
        wordBreak: 'break-word',
      }}
    >
      {text || 'Unknown Stream Control'}
    </Chip>
  );
}


// --- Render Model Operations ---

function RenderChipListModelOps(props: {
  opLog: Exclude<DVoidPlaceholderPart['opLog'], undefined>,
  contentScaling: ContentScaling,
  messagePendingIncomplete: boolean,
  fragmentId: DMessageFragmentId,
  onFragmentDelete?: (fragmentId: DMessageFragmentId) => void,
}) {

  // destructure
  const { contentScaling, opLog, fragmentId, onFragmentDelete } = props;

  // memo ordering - children right after their parent (recursive, for PFC nesting)
  const ordered = React.useMemo(() => {

    // fast path: no nesting -> keep insertion order
    if (!opLog.some(e => e.parentOpId)) return opLog;

    // collect children by parent
    const roots: DVoidPlaceholderMOp[] = [];
    const childrenOf = new Map<string, DVoidPlaceholderMOp[]>();
    for (const e of opLog)
      if (e.parentOpId) (childrenOf.get(e.parentOpId) ?? childrenOf.set(e.parentOpId, []).get(e.parentOpId)!).push(e);
      else roots.push(e);

    // recursively emit entry + descendants, then orphans
    const result: DVoidPlaceholderMOp[] = [];
    const placed = new Set<DVoidPlaceholderMOp>();
    const emit = (entry: DVoidPlaceholderMOp) => {
      result.push(entry);
      placed.add(entry);
      if (entry.opId)
        for (const child of childrenOf.get(entry.opId) ?? [])
          emit(child);
    };
    for (const root of roots) emit(root);
    for (const e of opLog) if (!placed.has(e)) result.push(e);

    return result;
  }, [opLog]);

  if (!ordered.length) return null;

  return (
    <BlocksContainer sx={_styles.opList}>

      {/* Operations list, with indentations */}
      {ordered.map((entry, i) => (
        <Box
          key={entry.opId}
          sx={!entry.level ? undefined : {
            ml: 2.125 * entry.level,
            borderLeft: '1px solid var(--joy-palette-neutral-outlinedBorder)',
            pl: 0.5,
          }}
        >
          <ModelOperationChip
            op={entry}
            contentScaling={contentScaling}
            messagePendingIncomplete={props.messagePendingIncomplete}
          />
        </Box>
      ))}

      {/* Harakiri chip, if possible (the div avoids x-stretching) */}
      {!!onFragmentDelete && <div>
        <OperationsHarakiriChip
          label='Clear steps'
          fragmentId={fragmentId}
          contentScaling={contentScaling}
          onFragmentDelete={onFragmentDelete}
        />
      </div>}

    </BlocksContainer>
  );
}

/** Memoized: unchanged entries of the log keep their identity, so a growing list renders its new chip only */
const ModelOperationChip = React.memo(function ModelOperationChip(props: {
  op: DVoidPlaceholderMOp,
  contentScaling: ContentScaling,
  messagePendingIncomplete: boolean,
}) {

  // state
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);

  // derived
  const { mot, cts, text, state, iTexts, oTexts } = useVertexLinksForDisplay(props.op);
  const { Icon, color } = modelOperationConfig[mot] ?? {};
  const isDone = state === 'done';
  const isError = state === 'error';
  const isFinished = isDone || isError;

  const iText = iTexts?.join('\n\n').trimStart() ?? null;
  const oText = oTexts?.join('\n') ?? null;
  const hasDetails = !!iText || !!oText;

  const timerIsActive = props.messagePendingIncomplete && !isFinished && Math.floor((Date.now() - cts) / 1000) < MODELOP_TIMEOUT_LIMIT;

  // [effect] show the elapsed time
  React.useEffect(() => {
    if (!timerIsActive) return; // prevent long-past timers to show
    const timerId = setInterval(() => {
      const elapsed = Math.floor((Date.now() - cts) / 1000);
      if (elapsed >= MODELOP_TIMEOUT_DELAY)
        setElapsedSeconds(elapsed);
    }, 1000);
    return () => {
      clearInterval(timerId);
      setElapsedSeconds(0);
    };
  }, [cts, timerIsActive]);


  // memo style
  const chipSx: SxProps = React.useMemo(() => ({
    ..._styles.opChip,
    ...(isFinished && _styles.opChipDone),
    ...(isError && { color: undefined /* we inherit 'warning' */ }),
    ...(hasDetails && { cursor: 'pointer' }),
    fontSize: themeScalingMap[props.contentScaling]?.blockFontSize ?? undefined,
  }), [isFinished, isError, hasDetails, props.contentScaling]);

  // stable sx, so RenderCodeMemo holds across the chip's own re-renders
  const inputCodeSx: SxProps = React.useMemo(() => ({ m: -1.5, fontSize: props.contentScaling }), [props.contentScaling]);

  const chipElement = (
    <Chip
      size='sm'
      color={isError ? 'warning' : isFinished ? 'neutral' : color}
      variant={isFinished ? 'plain' : 'soft'}
      onClick={!hasDetails ? undefined : () => false}
      startDecorator={isError ? <CloseRoundedIcon /> : isDone ? <CheckRoundedIcon /> : <Icon />}
      sx={chipSx}
    >
      <span className='agi-ellipsize'>
        {text}
        {elapsedSeconds >= MODELOP_TIMEOUT_DELAY && (
          <span style={{ opacity: 0.6 }}>
            {' · '}<span style={{ display: 'inline-block', minWidth: elapsedSeconds >= 60 ? '6ch' : '3ch' }}>{prettyDuration(elapsedSeconds * 1000)}</span>
          </span>
        )}
      </span>
    </Chip>
  );

  return !hasDetails ? chipElement : (
    <Tooltip variant='outlined' placement='top' arrow sx={_styles.opChipTooltip} title={
      <div>
        {/* Input: rendered as code if */}
        {!!iText && mot === 'code-exec' ? (
          <RenderCodeMemo
            code={iText}
            semiStableId={`model-op-input-${props.op.opId}`}
            title=''
            isPartial={false}
            renderHideTitle={true}
            sx={inputCodeSx}
          />
        ) : iText}

        {!!iTexts?.length && !!oTexts?.length && <Divider sx={{ my: 2 }} />}

        {!!oTexts?.length && oTexts.map((t, i) => (
          <span key={i} style={t.startsWith('exit code:') ? { color: 'var(--joy-palette-warning-plainColor)', fontWeight: 600 } : undefined}>
            {i > 0 && '\n'}{t}
          </span>
        ))}
      </div>
    }>
      {chipElement}
    </Tooltip>
  );
});

function OperationsHarakiriChip(props: {
  label: string,
  fragmentId: DMessageFragmentId, // used for self deletion
  contentScaling: ContentScaling,
  onFragmentDelete: (fragmentId: DMessageFragmentId) => void,
}) {

  const { fragmentId, onFragmentDelete } = props;

  // handler

  const handleDeleteSelf = React.useCallback(() => {
    onFragmentDelete(fragmentId);
  }, [fragmentId, onFragmentDelete]);


  // memo style
  const chipSx: SxProps = React.useMemo(() => ({
    ..._styles.opChip,
    ..._styles.opChipDone,
    fontSize: themeScalingMap[props.contentScaling]?.blockFontSize ?? undefined,
  }), [props.contentScaling]);

  return (
    <Chip
      size='sm'
      variant='plain'
      onClick={handleDeleteSelf}
      startDecorator={<ClearAllIcon /* sx={{ opacity: 0 }} */ />}
      sx={chipSx}
    >
      {props.label}
    </Chip>
  );
}


interface BlockPartPlaceholderProps {
  placeholderPart: DVoidPlaceholderPart,
  contentScaling: ContentScaling,
  messagePendingIncomplete: boolean,
  showAsDataStreamViz?: boolean,
  zenMode?: boolean,
  showNotices?: boolean, // show void dismissible notices

  // used for self deletion
  fragmentId: DMessageFragmentId,
  onFragmentDelete?: (fragmentId: DMessageFragmentId) => void,
  // onFragmentReplace?: (fragmentId: DMessageFragmentId, newFragment: DMessageContentFragment) => void,
}

/**
 * Transient placeholder: follow-ups, retries, model-op progress (with PFC nesting), dismissible notices, or italic text.
 * Memoized: a long list of steps does not re-render on every streaming update of the message around it (#1255).
 */
export const BlockPartPlaceholder = React.memo(function BlockPartPlaceholder({ placeholderPart, contentScaling, messagePendingIncomplete, showAsDataStreamViz, zenMode, showNotices, fragmentId, onFragmentDelete }: BlockPartPlaceholderProps) {

  // state
  const [showVisualization, setShowVisualization] = React.useState(false);

  // derived state
  const { pText, pDetail, pType, opLog, aixControl } = placeholderPart;
  const shouldShowViz = showAsDataStreamViz && !opLog?.length && !aixControl && pType !== 'notice';


  // [effect] if allowed trigger the viz effect in 6.28 seconds, otherwise clear it
  React.useEffect(() => {
    if (!shouldShowViz) return setShowVisualization(false);
    const timerId = setTimeout(() => setShowVisualization(true), DATASTREAM_VISUALIZATION_DELAY);
    return () => clearTimeout(timerId);
  }, [shouldShowViz]);


  // rendering switchboard

  // Alternative placeholder visualization
  if (shouldShowViz && showVisualization)
    return <Box className='agi-blocks-bleed'><DataStreamViz height={1 + 8 * 4} /></Box>;

  // 1. autoChatFollowUps's 'Follow Up' notices
  if (pType === 'chat-gen-follow-up')
    return <RenderChipFollowUp text={pText} />;

  // 2. AIX Control renderer - only for error correction retry
  if (aixControl?.ctl)
    return <RenderChipAixControl text={pText} aixControl={aixControl} />;

  // 2b. Neutral dismissible notice (e.g. earlier reasoning dropped), or a flow divider (the generation continued in a new request here)
  if (pType === 'notice') return !showNotices ? null : placeholderPart.pNoticeKind === 'flow-cont' ? (
    <RenderDividerNotice text={pText} detail={pDetail} />
  ) : (
    <RenderChipNotice text={pText} detail={pDetail} warn={placeholderPart.pNoticeLevel === 'warn'} fragmentId={fragmentId} onFragmentDelete={onFragmentDelete} />
  );

  // 3. Model operation render - stacked list when multiple operations, single chip otherwise
  if (opLog?.length) return zenMode ? null : (
    <RenderChipListModelOps
      opLog={opLog}
      contentScaling={adjustContentScaling(contentScaling, -1)}
      messagePendingIncomplete={messagePendingIncomplete}
      fragmentId={fragmentId}
      onFragmentDelete={onFragmentDelete}
    />
  );

  // 4. 'placeholder text' in italic - used in various places in the app
  return (
    <ScaledTextBlockRenderer
      text={pText}
      contentScaling={contentScaling}
      textRenderVariant='text'
      // showAsDanger={false}
      showAsItalic={true}
    />
  );
});
