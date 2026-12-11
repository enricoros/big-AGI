import * as React from 'react';

import { Typography } from '@mui/joy';

import type { DModelsServiceId } from '~/common/stores/llms/llms.service.types';
import { AlreadySet } from '~/common/components/AlreadySet';
import { ExternalLink } from '~/common/components/ExternalLink';
import { FormInputKey } from '~/common/components/forms/FormInputKey';
import { InlineError } from '~/common/components/InlineError';
import { Link } from '~/common/components/Link';
import { SetupFormRefetchButton } from '~/common/components/forms/SetupFormRefetchButton';
import { useToggleableBoolean } from '~/common/util/hooks/useToggleableBoolean';

import { ApproximateCosts } from '../ApproximateCosts';
import { ModelVendorVuto } from './vuto.vendor';
import { useLlmUpdateModels } from '../../llm.client.hooks';
import { useServiceSetup } from '../useServiceSetup';


const VUTO_API_LINK = 'https://vuto.ai/console/keys';
const VUTO_DEV_LINK = 'https://vuto.ai/developers';


export function VutoServiceSetup(props: { serviceId: DModelsServiceId }) {

  // external state
  const {
    service, serviceAccess, serviceHasCloudTenantConfig, serviceHasLLMs,
    serviceSetupValid, updateSettings,
  } = useServiceSetup(props.serviceId, ModelVendorVuto);

  // derived state
  const { oaiKey: vutoKey } = serviceAccess;
  const needsUserKey = !serviceHasCloudTenantConfig;

  // advanced mode
  const advanced = useToggleableBoolean(false);

  // key validation
  const shallFetchSucceed = !needsUserKey || (!!vutoKey && serviceSetupValid);
  const showKeyError = !!vutoKey && !serviceSetupValid;

  // fetch models
  const { isFetching, refetch, isError, error } =
    useLlmUpdateModels(!serviceHasLLMs && shallFetchSucceed, service);


  return <>

    <ApproximateCosts serviceId={service?.id}>
      <div>
        <Typography level='body-sm'>
          Vuto 2 by Vuto, over the OpenAI-compatible API. See the <ExternalLink href={VUTO_DEV_LINK}>developer docs</ExternalLink>.
        </Typography>
      </div>
    </ApproximateCosts>

    <FormInputKey
      autoCompleteId='vuto-key' label='Vuto API Key'
      rightLabel={<>{needsUserKey
        ? !vutoKey && <Link level='body-sm' href={VUTO_API_LINK} target='_blank'>API keys</Link>
        : <AlreadySet overridden={!!vutoKey} />}
      </>}
      value={vutoKey} onChange={value => updateSettings({ vutoKey: value })}
      required={needsUserKey} isError={showKeyError}
      placeholder='...'
    />

    <SetupFormRefetchButton refetch={refetch} disabled={/*!shallFetchSucceed ||*/ isFetching} loading={isFetching} error={isError} advanced={advanced} />

    {isError && <InlineError error={error} />}

  </>;
}
