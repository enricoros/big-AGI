// Origin: https://github.com/enricoros/big-AGI/issues/1057
// Design: unified block type policy table for AI settings (visibility, chat send, storage)

import * as React from 'react';

import { Box, Checkbox, ColorPaletteProp, Divider, Option, Select, Table, Typography } from '@mui/joy';
import AllInclusiveIcon from '@mui/icons-material/AllInclusive';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';

import { AIVndAntInlineFilesPolicy, AIVndGeminiVertexLinksPolicy, DAIBlockPolicySend, DAIBlockPolicyStore, useAIPreferencesStore, useAIContentPolicy } from '~/common/stores/store-ai';
import { AnthropicIcon } from '~/common/components/icons/vendors/AnthropicIcon';
import { GeminiIcon } from '~/common/components/icons/vendors/GeminiIcon';
import { GoodTooltip } from '~/common/components/GoodTooltip';
import { PhImageSquare } from '~/common/components/icons/phosphor/PhImageSquare';
import { PhWrench } from '~/common/components/icons/phosphor/PhWrench';
import { TooltipOutlined } from '~/common/components/TooltipOutlined';


// configuration
const NO_TOOLS = false; // not present yet in the branch, will remove this guard later


// --- Static option lists ---

// For now, the dropdowns expose only the `last-msgs-with` flavor of recency (the one that
// skips messages without the block). The other flavors (`last-blocks`, `last-msgs`) remain
// addressable programmatically and may surface later as a second axis in the UI.

const _sendOptions: { value: DAIBlockPolicySend; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'send-last-msgs-with:5', label: 'Last 5' },
  { value: 'send-last-msgs-with:3', label: 'Last 3' },
  { value: 'send-last-msgs-with:1', label: 'Last 1' },
  { value: 'none', label: 'None' },
] as const;

const _storeOptions: { value: DAIBlockPolicyStore; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'store-last-msgs-with:5', label: 'Last 5' },
  { value: 'store-last-msgs-with:3', label: 'Last 3' },
  { value: 'store-last-msgs-with:1', label: 'Last 1' },
  { value: 'discard', label: 'Discard' },
] as const;

// Anthropic File save options drive the existing vndAntInlineFiles policy:
// - 'off' (Link): keep the upstream reference; render as a link in chat
// - 'inline-file' (Embed): download and inline locally; upstream copy is kept (default)
// - 'inline-file-and-delete' (Embed & Delete): inline locally, then delete upstream copy
// - 'discard' (Discard): delete the upstream copy without embedding; a void notice marks the spot (#1201)
const _antFilesSaveOptions: { value: AIVndAntInlineFilesPolicy; label: string; description: string }[] = [
  { value: 'off', label: 'Link', description: 'Keep the file on Anthropic servers and show a link in chat.' },
  { value: 'inline-file', label: 'Embed', description: 'Download and embed a local copy; keep the upstream copy on Anthropic servers.' },
  { value: 'inline-file-and-delete', label: 'Embed & Delete', description: 'Download and embed a local copy, then delete the upstream copy from Anthropic servers.' },
  { value: 'discard', label: 'Discard', description: 'Delete every generated file from Anthropic servers without embedding it. The file stays in the code sandbox for the model; nothing about it is sent back to the model.' },
];

// Vertex AI Links options drive the vndGeminiVertexLinks policy:
// - 'as-is' (default): keep the opaque Google redirect URLs; messages offer a manual 'Resolve' action
// - 'resolve': resolve live search steps for display; save real URLs when a message completes (chat, Beam rays before merge)
const _geminiLinksSaveOptions: { value: AIVndGeminiVertexLinksPolicy; label: string; description: string }[] = [
  { value: 'as-is', label: 'As-Is', description: 'Keep the encrypted Google redirect URLs; messages offer a one-click Resolve action.' },
  { value: 'resolve', label: 'Resolve', description: 'Resolve links in live search steps and save destination URLs when a message completes. Sends requests to Google\'s redirect service. Failed or expired links stay unchanged.' },
];


// --- Reusable presentational cell components ---

function LabelCell(props: { icon: React.ReactNode; label: string /*; description: string*/ }) {
  return (
    <td>
      {/*<TooltipOutlined title={props.description}>*/}
      <Box sx={{ pl: 1, display: 'flex', alignItems: 'center', gap: 1.25 }}>
        {props.icon}
        <Typography level='body-sm'>{props.label}</Typography>
      </Box>
      {/*</TooltipOutlined>*/}
    </td>
  );
}

function ShowCell(props: { checked?: boolean; checkmarkTooltip?: string, onChange?: (checked: boolean) => void }) {
  return (
    <td>
      <Box sx={{ display: 'flex', justifyContent: 'center' }}>
        {props.onChange ? (
          <Checkbox size='sm' checked={!!props.checked} onChange={(e) => props.onChange!(e.target.checked)} />
        ) : (
          <TooltipOutlined title={props.checkmarkTooltip ?? 'Always shown'}>
            <Typography level='body-xs' sx={{ opacity: 0.4 }}>
              <CheckRoundedIcon />
            </Typography>
          </TooltipOutlined>
        )}
      </Box>
    </td>
  );
}

// 'not applicable' mark, in the color of the read-only checkmark (text.icon at 0.4)
function NotApplicableDash() {
  return <Divider sx={{ mx: 'auto', width: '1.25rem', '--Divider-lineColor': 'var(--joy-palette-text-icon)', opacity: 0.4 }} />;
}

function SendCell(props: { value: DAIBlockPolicySend | null; onChange?: (v: DAIBlockPolicySend) => void; fixedLabel?: string }) {
  return (
    <td>
      {props.value !== null && props.onChange ? (
        <Select
          size='sm'
          variant='outlined'
          value={props.value}
          onChange={(_e, v) => v && props.onChange!(v)}
          sx={{ minWidth: 72, fontSize: undefined }}
        >
          {_sendOptions.map(o => <Option key={o.value} value={o.value}>{o.label}</Option>)}
        </Select>
      ) : props.fixedLabel ? (
        <Typography level='body-sm' sx={{ opacity: 0.5, textAlign: 'center' }}>{props.fixedLabel}</Typography>
      ) : (
        <NotApplicableDash />
      )}
    </td>
  );
}

function StoreCell(props: { value: DAIBlockPolicyStore | null; onChange?: (v: DAIBlockPolicyStore) => void; fixedLabel?: string; warnIfPartial?: boolean }) {
  const color = props.value === 'discard' ? 'danger'
    : (props.warnIfPartial && props.value !== 'all' && props.value !== null) ? 'warning'
      : undefined;
  return (
    <td>
      {props.value !== null && props.onChange ? (
        <Select
          size='sm'
          variant='outlined'
          color={color}
          value={props.value}
          onChange={(_e, v) => v && props.onChange!(v)}
          sx={{ minWidth: 72, fontSize: undefined }}
        >
          {_storeOptions.map(o => <Option key={o.value} value={o.value}>{o.label}</Option>)}
        </Select>
      ) : props.fixedLabel ? (
        <Typography level='body-sm' sx={{ opacity: 0.5, textAlign: 'center' }}>{props.fixedLabel}</Typography>
      ) : (
        <NotApplicableDash />
      )}
    </td>
  );
}

// a vendor policy select, its options explained in the tooltip
function VendorPolicyCell<T extends string>(props: {
  title: string;
  options: readonly { value: T; label: string; description: string }[];
  value: T;
  color?: ColorPaletteProp;
  onChange: (v: T) => void;
}) {
  return (
    <td>
      <TooltipOutlined title={
        <Box sx={{ p: 0.5, display: 'grid', gap: 0.75, maxWidth: 320, fontSize: 'xs' }}>
          <Box fontSize='sm' fontWeight='lg'>{props.title}</Box>
          {props.options.map(o => <div key={o.value}><b>{o.label}</b>: {o.description}</div>)}
        </Box>
      }>
        <Select
          size='sm'
          variant='outlined'
          color={props.color}
          value={props.value}
          onChange={(_e, v) => v && props.onChange(v)}
          sx={{ minWidth: 72, fontSize: undefined }}
        >
          {props.options.map(o => <Option key={o.value} value={o.value}>{o.label}</Option>)}
        </Select>
      </TooltipOutlined>
    </td>
  );
}


// --- Per-row components: each subscribes only to the store keys it needs ---

function ImagesRow() {

  // external state
  const policy = useAIContentPolicy('aix.images');
  const { setBlockPolicy } = useAIPreferencesStore.getState();

  return (
    <tr>
      <LabelCell icon={<PhImageSquare sx={{ fontSize: 'lg' }} />} label='Images' /*description='Generated and attached images'*/ />
      <ShowCell checked={policy.show} onChange={(show) => setBlockPolicy('aix.images', { show })} />
      <SendCell value={policy.send} onChange={(send) => setBlockPolicy('aix.images', { send })} />
      <StoreCell value={policy.store} onChange={(store) => setBlockPolicy('aix.images', { store })} warnIfPartial />
    </tr>
  );
}

function ThinkingRow() {

  // external state
  const policy = useAIContentPolicy('aix.thinking');
  const { setBlockPolicy } = useAIPreferencesStore.getState();

  return (
    <tr>
      <LabelCell icon={<AllInclusiveIcon sx={{ fontSize: 'lg' }} />} label='Thinking' /*description='Reasoning traces from AI models'*/ />
      <ShowCell checked={policy.show} onChange={(show) => setBlockPolicy('aix.thinking', { show })} />
      <SendCell value={policy.send} onChange={(send) => setBlockPolicy('aix.thinking', { send })} />
      <StoreCell value={policy.store} onChange={(store) => setBlockPolicy('aix.thinking', { store })} />
    </tr>
  );
}

function ToolsRow() {

  // external state
  const policy = useAIContentPolicy('aix.tools');
  const { setBlockPolicy } = useAIPreferencesStore.getState();

  return (
    <tr>
      <LabelCell icon={<PhWrench sx={{ fontSize: 'lg' }} />} label='Tool calls' /*description='Tool invocations and responses'*/ />
      <ShowCell checked={policy.show} onChange={(show) => setBlockPolicy('aix.tools', { show })} />
      <SendCell value={policy.send} onChange={(send) => setBlockPolicy('aix.tools', { send })} />
      <StoreCell value={policy.store} onChange={(store) => setBlockPolicy('aix.tools', { store })} />
    </tr>
  );
}

// Anthropic File: a vendor-special row. The file always renders (as an image/attachment if
// embedded, or as a link reference if not). The "Save" dropdown drives vndAntInlineFiles directly.
function AntFilesRow() {

  // external state
  const policy = useAIPreferencesStore(s => s.vndAntInlineFiles);
  const { setVndAntInlineFiles } = useAIPreferencesStore.getState();

  return (
    <tr>
      <LabelCell icon={<AnthropicIcon sx={{ fontSize: 'lg' }} />} label='Anthropic Files' /*description='Anthropic-hosted container files'*/ />
      <ShowCell />
      <SendCell value={null} />
      <VendorPolicyCell
        title='Saving Anthropic Files'
        options={_antFilesSaveOptions}
        value={policy}
        color={policy === 'off' ? 'warning' : policy === 'discard' ? 'danger' : undefined}
        onChange={setVndAntInlineFiles}
      />
    </tr>
  );
}

// Gemini/Vertex AI grounding links: a vendor-special row. Links always render and are always
// sent in the history; the "Save" dropdown also controls URL resolution in live search steps.
function GeminiLinksRow() {

  // external state
  const policy = useAIPreferencesStore(s => s.vndGeminiVertexLinks);
  const { setVndGeminiVertexLinks } = useAIPreferencesStore.getState();

  return (
    <tr>
      <LabelCell icon={<GeminiIcon sx={{ fontSize: 'lg' }} />} label='Vertex AI Links' /*description='Google grounding redirect links'*/ />
      <ShowCell />
      <SendCell value={null} />
      <VendorPolicyCell title='Vertex AI Links' options={_geminiLinksSaveOptions} value={policy} onChange={setVndGeminiVertexLinks} />
    </tr>
  );
}


// --- Table shell ---

function ColumnHeader(props: { label: string; tooltip?: React.ReactNode }) {
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
      {props.label}
      {!!props.tooltip && (
        <GoodTooltip title={props.tooltip} arrow placement='top'>
          <InfoOutlinedIcon sx={{ cursor: 'pointer', fontSize: 'md', color: 'primary.solidBg' }} />
        </GoodTooltip>
      )}
    </Box>
  );
}


export function BlockTypePoliciesTable() {
  return (
    <Table
      size='sm'
      variant='outlined'
      stripe={undefined}
      borderAxis='none'
      sx={{
        '& th': { fontSize: 'calc(var(--joy-fontSize-sm) - 1px)', fontWeight: 'md', py: 1, px: 1, backgroundColor: 'background.level1' },
        '& td': { verticalAlign: 'middle', py: 0.75, px: 0.5 },
        '& tr td': { borderTop: '1px solid', borderColor: 'divider' },
        tableLayout: 'fixed',
        backgroundColor: 'background.popup',
        '--unstable_actionRadius': '8px', // borderRadius: 'sm',
        overflow: 'hidden',
      }}
    >
      <thead>
        <tr>
          <th style={{ width: '30%', paddingLeft: '0.75rem' }}>AI Content</th>
          <th style={{ width: '10%', textAlign: 'center', paddingInline: 0 }} aria-label='Show'>
            {/*<VisibilityOutlinedIcon sx={{ fontSize: 'md', verticalAlign: 'middle' }} />*/}
            Show
          </th>
          <th style={{ width: '30%' }}>
            <ColumnHeader label='Chat' tooltip='How much content of this type to include in the history sent to the model. Applies to both AI and user content.' />
          </th>
          <th style={{ width: '30%' }}>
            <ColumnHeader label='Save' tooltip='How much AI-generated content of this type to keep in persistent storage. User-attached content is always preserved.' />
          </th>
        </tr>
      </thead>
      <tbody>
        <ImagesRow />
        <ThinkingRow />
        {!NO_TOOLS && <ToolsRow />}
        <AntFilesRow />
        <GeminiLinksRow />
      </tbody>
    </Table>
  );
}
