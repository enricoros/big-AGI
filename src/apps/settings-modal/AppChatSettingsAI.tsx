import * as React from 'react';

import { Box, FormControl, Switch, Typography } from '@mui/joy';
import CodeIcon from '@mui/icons-material/Code';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import RefreshIcon from '@mui/icons-material/Refresh';
import WarningRoundedIcon from '@mui/icons-material/WarningRounded';

import { ModelsRefreshAlert, ModelsRefreshIconButton } from '~/modules/llms/components/ModelsRefreshAlert';

import type { DModelDomainId } from '~/common/stores/llms/model.domains.types';
import { ExpanderSection } from '~/common/components/ExpanderSection';
import { FormLabelStart } from '~/common/components/forms/FormLabelStart';
import { FormSelectControl, FormSelectOption } from '~/common/components/forms/FormSelectControl';
import { ConfirmIconButton } from '~/common/components/ConfirmIconButton';
import { AIVndOaiBeamSandboxPolicy, resetAIPreferencesToDefaults, useAIContentPoliciesAreDefault, useAIPreferencesStore } from '~/common/stores/store-ai';
import { useLLMSelect } from '~/common/components/forms/useLLMSelect';
import { useModelDomain, useModelDomainAutoModelLabel } from '~/common/stores/llms/hooks/useModelDomain';
import { useModelsZeroState } from '~/common/stores/llms/hooks/useModelsZeroState';

import type { TokenCountingMethod } from '../chat/store-app-chat';
import { useChatAutoAI } from '../chat/store-app-chat';

import { BlockTypePoliciesTable } from './BlockTypePoliciesTable';
import { ModelsSetupButton } from './settings-ui/AppChatSettingsUI';


const _tokenCountingMethodOptions: FormSelectOption<TokenCountingMethod>[] = [
  {
    value: 'approximate',
    label: 'Fast',
    description: 'Lightweight: ~90% approximation',
  },
  {
    value: 'accurate',
    label: 'Precise',
    description: 'Accurate tokenizer, heavier',
  },
] as const;


const _vndOaiBeamSandboxOptions: FormSelectOption<AIVndOaiBeamSandboxPolicy>[] = [
  { value: 'all', label: 'All beams', description: 'Default, all share it' },
  { value: 'first', label: 'First beam', description: 'One keeps it, others fresh' },
  { value: 'none', label: 'None', description: 'Every beam starts fresh' },
] as const;

const _styles = {

  // sub-section content inside an ExpanderSection: stack the form rows with their own rhythm
  sectionBody: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    pt: 1,
  },

  domainModelSelect: {
    minWidth: 214,
    backgroundColor: 'background.popup',
  },

} as const;


function FormControlDomainModel(props: {
  domainId: DModelDomainId,
  title: React.ReactNode,
  description?: React.ReactNode,
  tooltip?: React.ReactNode,
}) {

  // external state
  const { domainModelId, assignDomainModelId, assignDomainModelAuto, resolvedModelIsAuto } = useModelDomain(props.domainId);
  const autoModelLabel = useModelDomainAutoModelLabel(props.domainId);
  const [_llm, llmComponent] = useLLMSelect(domainModelId, assignDomainModelId, {
    label: '',
    setLlmToAuto: assignDomainModelAuto,
    isLlmAuto: resolvedModelIsAuto,
    autoModelLabel,
    sx: _styles.domainModelSelect,
  });

  return (
    <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between' }}>
      <FormLabelStart
        title={props.title}
        description={props.description}
        tooltip={props.tooltip}
      />
      {llmComponent}
    </FormControl>
  );
}


export function AppChatSettingsAI() {

  // external state
  const isMissingModels = useModelsZeroState();
  const contentPoliciesAreDefault = useAIContentPoliciesAreDefault();
  const vndOaiBeamSandbox = useAIPreferencesStore(state => state.vndOaiBeamSandbox);
  const {
    autoSuggestAttachmentPrompts, setAutoSuggestAttachmentPrompts,
    autoSuggestDiagrams, setAutoSuggestDiagrams,
    autoSuggestHTMLUI, setAutoSuggestHTMLUI,
    autoTitleChat, setAutoTitleChat,
    tokenCountingMethod, setTokenCountingMethod,
  } = useChatAutoAI();

  const showModelIcons = false; // useUIComplexityMode() === 'extra';

  // callbacks

  const handleAutoSetChatTitleChange = (event: React.ChangeEvent<HTMLInputElement>) => setAutoTitleChat(event.target.checked);

  const handleAutoSuggestAttachmentPromptsChange = (event: React.ChangeEvent<HTMLInputElement>) => setAutoSuggestAttachmentPrompts(event.target.checked);

  const handleAutoSuggestDiagramsChange = (event: React.ChangeEvent<HTMLInputElement>) => setAutoSuggestDiagrams(event.target.checked);

  const handleAutoSuggestHTMLUIChange = (event: React.ChangeEvent<HTMLInputElement>) => setAutoSuggestHTMLUI(event.target.checked);

  // const handleAutoSuggestQuestionsChange = (event: React.ChangeEvent<HTMLInputElement>) => setAutoSuggestQuestions(event.target.checked);

  return <>

    <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
      <FormLabelStart title='AI Models' description='Configure' />
      <Box sx={{ display: 'flex', gap: 1 }}>
        {!isMissingModels && <ModelsRefreshIconButton sx={{ boxShadow: 'xs' }} />}
        <ModelsSetupButton isMissingModels={isMissingModels} />
      </Box>
    </FormControl>
    {/* refresh session status, while it runs and after: opens the Updates screen */}
    <ModelsRefreshAlert />

    {/* Content Policies*/}

    <Typography level='body-sm' endDecorator={
      !contentPoliciesAreDefault && <ConfirmIconButton icon={RefreshIcon} tooltip='Reset to defaults' onConfirm={resetAIPreferencesToDefaults} />
    }>
      Content Policies:
    </Typography>

    <BlockTypePoliciesTable />

    <FormSelectControl<AIVndOaiBeamSandboxPolicy>
      title='OpenAI Sandbox in Beam'
      tooltip={<>
        Which parallel beams reuse the OpenAI code sandbox (files, Python state) from the previous turn. OpenAI runs one request per sandbox at a time, so 3+ beams sharing it can stall for minutes.
        <ul>
          <li><b>All beams</b>: all share it (default).</li>
          <li><b>First beam</b>: one beam keeps it, the others start fresh.</li>
          <li><b>None</b>: every beam starts fresh.</li>
        </ul>
        Only affects OpenAI models.
      </>}
      options={_vndOaiBeamSandboxOptions}
      value={vndOaiBeamSandbox}
      onChange={useAIPreferencesStore.getState().setVndOaiBeamSandbox}
    />


    {/* Specialized Models */}

    <div>
      <ExpanderSection title='Default Models' initialExpanded={false} persistentDivider>
        <Box sx={_styles.sectionBody}>

          <FormControlDomainModel
            domainId='codeApply'
            title={!showModelIcons ? 'Coding model' : <><CodeIcon color='primary' sx={{ fontSize: 'lg', mr: 0.5, mb: 0.25 }} />Coding model</>}
            description='Code tasks'
            tooltip={<>
              Smart <b>code editing</b> model (must support Tool Calls) with great coding skills and not too slow. Used for:
              <ul>
                <li>Diagrams generation</li>
                <li>HTML UI generation</li>
                <li>Forward compatibility</li>
              </ul>
              Ideally select a Sonnet 3.5-class model.
            </>}
          />

          <FormControlDomainModel
            domainId='fastUtil'
            title={!showModelIcons ? 'Utility model' : <><EditRoundedIcon color='primary' sx={{ fontSize: 'lg', mr: 0.5, mb: 0.25 }} />Utility model</>}
            description='Titles, misc tasks'
            tooltip={<>
              Lightweight model (must support Tool Calls) used for &quot;fast&quot;, low-cost operations, such as:
              <ul>
                <li>Chat title generation</li>
                <li>Attachment prompts</li>
                <li>Drawing prompts</li>
                <li>And more</li>
              </ul>
              For chat messages and similar high-quality content, the chat model is used instead.
            </>}
          />

          <FormControlDomainModel
            domainId='imageCaption'
            title='Vision model'
            description='Image captioning'
            tooltip='Vision model used to generate text descriptions of images when the Caption (Text) attachment option is selected.'
          />

          <FormSelectControl
            title='Token Counting'
            tooltip='Controls how tokens are counted for context limits and pricing estimates.'
            options={_tokenCountingMethodOptions}
            value={tokenCountingMethod}
            onChange={setTokenCountingMethod}
          />

        </Box>
      </ExpanderSection>
    </div>


    {/* Box wrap collapses the ExpanderSection fragment (header + content) into a single
        parent-grid cell so the surrounding grid gap only applies between sections. */}
    <div>
      <ExpanderSection title='Automatic AI Functions' initialExpanded={false} persistentDivider>
        <Box sx={_styles.sectionBody}>

          <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between' }}>
            <FormLabelStart title='Chat Auto-Title'
                            description={autoTitleChat ? 'Auto' : 'Manual only'}
                            tooltip='[Utility model]  Automatically generates relevant titles for new chat conversations. Highly advised to leave this on.'
                            tooltipWarning={!autoTitleChat} />
            <Switch checked={autoTitleChat} onChange={handleAutoSetChatTitleChange}
                    endDecorator={autoTitleChat ? 'On' : 'Off'}
                    slotProps={{ endDecorator: { sx: { minWidth: 26 } } }} />
          </FormControl>

          <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between' }}>
            <FormLabelStart title='Attachment Prompts'
                            description={autoSuggestAttachmentPrompts ? 'Guess Actions' : 'Off'}
                            tooltip={!autoSuggestAttachmentPrompts ? undefined : '[Utility model]  Suggests actions/prompts when attachments are added to the conversation.'} />
            <Switch checked={autoSuggestAttachmentPrompts} onChange={handleAutoSuggestAttachmentPromptsChange}
                    endDecorator={autoSuggestAttachmentPrompts ? 'On' : 'Off'}
                    slotProps={{ endDecorator: { sx: { minWidth: 26 } } }} />
          </FormControl>

          <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between' }}>
            <FormLabelStart title='Generative Diagrams'
                            description={autoSuggestDiagrams ? 'Add Diagrams' : 'Off'}
                            tooltip={!autoSuggestDiagrams ? undefined : '[Coding model]  Automatically creates visual diagrams and flowcharts when the AI detects that a response would be clearer with a visual representation.'} />
            <Switch checked={autoSuggestDiagrams} onChange={handleAutoSuggestDiagramsChange}
                    endDecorator={autoSuggestDiagrams ? 'On' : 'Off'}
                    slotProps={{ endDecorator: { sx: { minWidth: 26 } } }} />
          </FormControl>

          <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between' }}>
            <FormLabelStart
              title='Generative UIs'
              description={autoSuggestHTMLUI ? 'Add HTML' : 'Off'}
              tooltipWarning={autoSuggestHTMLUI}
              tooltip={!autoSuggestHTMLUI ? undefined : <>
                [Coding model] Creates interactive UI components within chat responses when appropriate.
                <hr />
                SECURITY WARNING: THIS TURNS ON JS/HTML CODE EXECUTION WITHIN CHAT MESSAGES
                <hr />
                ALPHA QUALITY FOR TESTING ONLY. Use at your own risk.
              </>}
            />
            <Switch checked={autoSuggestHTMLUI} onChange={handleAutoSuggestHTMLUIChange}
                    endDecorator={autoSuggestHTMLUI ? <div>On{' '}<WarningRoundedIcon sx={{ cursor: 'pointer', color: 'red' }} /></div> : 'Off'}
                    slotProps={{ endDecorator: { sx: { minWidth: 26 } } }} />
          </FormControl>

          {/*<FormControl disabled orientation='horizontal' sx={{ justifyContent: 'space-between' }}>*/}
          {/*  <FormLabelStart title='Auto Questions'*/}
          {/*                  description={autoSuggestQuestions ? 'LLM Questions' : 'Off'}*/}
          {/*                  tooltip={<>Vote <Link href='https://github.com/enricoros/big-agi/issues/228' target='_blank'>#228</Link></>} />*/}
          {/*  <Switch checked={autoSuggestQuestions} onChange={handleAutoSuggestQuestionsChange}*/}
          {/*          endDecorator={autoSuggestQuestions ? 'On' : 'Off'}*/}
          {/*          slotProps={{ endDecorator: { sx: { minWidth: 26 } } }} />*/}
          {/*</FormControl>*/}

        </Box>
      </ExpanderSection>
    </div>

  </>;
}
