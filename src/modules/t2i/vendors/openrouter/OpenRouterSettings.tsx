import * as React from 'react';

import { FormSelectAutoControl } from '~/common/components/forms/FormSelectAutoControl';
import { Link } from '~/common/components/Link';
import { modelPickOrAuto } from '~/common/util/modelPickUtils';

import type { DT2IProfileOpenRouter } from '../../t2i.types';
import { OPENROUTER_IMAGE_MODEL_IDS, OPENROUTER_IMAGE_MODELS, openRouterImageModelLabel } from './openrouter.models';


const _catalogLink = <Link level='body-sm' href='https://openrouter.ai/models?fmt=cards&output_modalities=image' target='_blank'>Image models</Link>;


export function OpenRouterSettings(props: {
  profile: DT2IProfileOpenRouter;
  onUpdateProfile: (update: Partial<DT2IProfileOpenRouter>) => void;
}) {

  const { onUpdateProfile } = props;

  const handleModel = React.useCallback((model: string | undefined) => onUpdateProfile({ model }), [onUpdateProfile]);

  const model = modelPickOrAuto(props.profile.model, OPENROUTER_IMAGE_MODEL_IDS); // a pick the catalog no longer lists shows as Auto

  return (
    <FormSelectAutoControl
      title='Model'
      description={model ? _catalogLink : undefined}
      options={OPENROUTER_IMAGE_MODELS}
      autoLabel={openRouterImageModelLabel(undefined)} // floats with the catalog
      value={model}
      onChange={handleModel}
    />
  );
}
