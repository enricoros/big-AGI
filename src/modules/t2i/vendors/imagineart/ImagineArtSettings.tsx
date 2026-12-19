import * as React from 'react';

import { FormSelectAutoControl } from '~/common/components/forms/FormSelectAutoControl';
import { Link } from '~/common/components/Link';
import { modelPickOrAuto } from '~/common/util/modelPickUtils';

import type { DT2IProfileImagineArt } from '../../t2i.types';
import { IMAGINEART_IMAGE_MODEL_IDS, IMAGINEART_IMAGE_MODELS, imagineArtAspectRatios, imagineArtImageModelLabel } from './imagineart.models';


const _catalogLink = <Link level='body-sm' href='https://platform.imagine.art/docs' target='_blank'>ImagineArt API</Link>;


export function ImagineArtSettings(props: {
  profile: DT2IProfileImagineArt;
  onUpdateProfile: (update: Partial<DT2IProfileImagineArt>) => void;
}) {

  const { onUpdateProfile } = props;

  const handleModel = React.useCallback((model: string | undefined) => onUpdateProfile({ model }), [onUpdateProfile]);
  const handleAspectRatio = React.useCallback((aspectRatio: string | undefined) => onUpdateProfile({ aspectRatio }), [onUpdateProfile]);

  const model = modelPickOrAuto(props.profile.model, IMAGINEART_IMAGE_MODEL_IDS); // a pick the catalog no longer lists shows as Auto
  const aspectRatioOptions = imagineArtAspectRatios(props.profile.model).map(ratio => ({ value: ratio, label: ratio }));
  const aspectRatio = props.profile.aspectRatio && aspectRatioOptions.some(o => o.value === props.profile.aspectRatio)
    ? props.profile.aspectRatio
    : undefined; // a ratio this model does not take shows as Auto, and the client drops it

  return <>
    <FormSelectAutoControl
      title='Model'
      description={model ? _catalogLink : undefined}
      options={IMAGINEART_IMAGE_MODELS}
      autoLabel={imagineArtImageModelLabel(undefined)} // floats with the catalog
      value={model}
      onChange={handleModel}
    />
    <FormSelectAutoControl
      title='Aspect Ratio'
      options={aspectRatioOptions}
      autoLabel='Model default'
      value={aspectRatio}
      onChange={handleAspectRatio}
    />
  </>;
}
