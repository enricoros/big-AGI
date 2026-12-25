import * as React from 'react';

import type { DModelsServiceId } from '~/common/stores/llms/llms.service.types';
import { AlreadySet } from '~/common/components/AlreadySet';
import { ExternalLink } from '~/common/components/ExternalLink';
import { FormInputKey } from '~/common/components/forms/FormInputKey';
import { FormTextField } from '~/common/components/forms/FormTextField';
import { InlineError } from '~/common/components/InlineError';
import { SetupFormClientSideToggle } from '~/common/components/forms/SetupFormClientSideToggle';
import { SetupFormRefetchButton } from '~/common/components/forms/SetupFormRefetchButton';
import { useToggleableBoolean } from '~/common/util/hooks/useToggleableBoolean';

import { ApproximateCosts } from '../ApproximateCosts';
import { useLlmUpdateModels } from '../../llm.client.hooks';
import { useServiceSetup } from '../useServiceSetup';

import { ModelVendorNeuroRouters } from './neurorouters.vendor';


const NEUROROUTERS_KEYS_LINK = 'https://neurorouters.com/billing?activeTab=api_keys';
const NEUROROUTERS_DOCS_LINK = 'https://neurorouters.com/docs';


export function NeuroRoutersServiceSetup(props: { serviceId: DModelsServiceId }) {

  // external state
  const {
    service, serviceAccess, serviceHasCloudTenantConfig, serviceHasLLMs,
    serviceSetupValid, updateSettings,
  } = useServiceSetup(props.serviceId, ModelVendorNeuroRouters);

  // derived state
  const { clientSideFetch, oaiKey: neuroroutersKey, oaiHost: neuroroutersHost } = serviceAccess;
  const needsUserKey = !serviceHasCloudTenantConfig;

  // advanced mode: initialize open if CSF or a custom host is enabled, let user toggle freely
  const advanced = useToggleableBoolean(!!clientSideFetch || !!neuroroutersHost);
  const showAdvanced = advanced.on;

  // key validation
  const shallFetchSucceed = !needsUserKey || (!!neuroroutersKey && serviceSetupValid);
  const showKeyError = !!neuroroutersKey && !serviceSetupValid;

  // fetch models
  const { isFetching, refetch, isError, error } =
    useLlmUpdateModels(!serviceHasLLMs && shallFetchSucceed, service);


  return <>

    <ApproximateCosts serviceId={service?.id} />

    <FormInputKey
      autoCompleteId='neurorouters-key' label='NeuroRouters API Key'
      rightLabel={<>{needsUserKey
        ? !neuroroutersKey && <>
          <ExternalLink level='body-sm' href={NEUROROUTERS_KEYS_LINK}>API keys</ExternalLink>
          {' · '}
          <ExternalLink level='body-sm' href={NEUROROUTERS_DOCS_LINK}>Docs</ExternalLink>
        </>
        : <AlreadySet overridden={!!neuroroutersKey} />}
      </>}
      value={neuroroutersKey} onChange={value => updateSettings({ neuroroutersKey: value })}
      required={needsUserKey} isError={showKeyError}
      placeholder='nr_...'
    />

    {showAdvanced && <FormTextField
      autoCompleteId='neurorouters-host'
      title='API Host'
      tooltip={'An alternative NeuroRouters OpenAI-compatible endpoint to use instead of the default.\n\nDefault: https://neurorouters.com/api'}
      placeholder='https://neurorouters.com/api'
      value={neuroroutersHost}
      onChange={text => updateSettings({ neuroroutersHost: text })}
    />}

    {showAdvanced && <SetupFormClientSideToggle
      visible={!!neuroroutersKey}
      checked={!!clientSideFetch}
      onChange={on => updateSettings({ csf: on })}
      helpText='Connect directly to NeuroRouters API from your browser instead of through the server.'
    />}

    <SetupFormRefetchButton refetch={refetch} disabled={isFetching} loading={isFetching} error={isError} advanced={advanced} />

    {isError && <InlineError error={error} />}

  </>;
}
