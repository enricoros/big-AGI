import * as React from 'react';

import { FormSelectAutoControl, type FormSelectAutoOption } from '~/common/components/forms/FormSelectAutoControl';
import { FormTextField } from '~/common/components/forms/FormTextField';

import type { DT2IProfileLocalAI, LocalAIImageSize } from '../../t2i.types';
import { LOCALAI_IMAGE_AUTO } from './localai.models';


const _SIZES: FormSelectAutoOption<LocalAIImageSize>[] = [
  { value: '256x256', label: '256' },
  { value: '512x512', label: '512' },
  { value: '1024x1024', label: '1024' },
];


/** LocalAI settings: a model name of the LocalAI server, and a square size; unset is Auto, see LOCALAI_IMAGE_AUTO. */
export function LocalAISettings(props: {
  profile: DT2IProfileLocalAI;
  onUpdateProfile: (update: Partial<DT2IProfileLocalAI>) => void;
}) {

  const { profile, onUpdateProfile } = props;

  const handleSize = React.useCallback((size: LocalAIImageSize | undefined) => onUpdateProfile({ size }), [onUpdateProfile]);

  return <>

    <FormTextField
      autoCompleteId='t2i-localai-model'
      title='Model'
      description='Blank = Auto'
      placeholder={LOCALAI_IMAGE_AUTO.model}
      value={profile.model ?? ''}
      onChange={text => onUpdateProfile({ model: text || undefined })}
      inputSx={{ maxWidth: 210 }}
    />

    <FormSelectAutoControl
      title='Size'
      options={_SIZES}
      autoLabel={_SIZES.find(size => size.value === LOCALAI_IMAGE_AUTO.size)?.label}
      value={profile.size}
      onChange={handleSize}
    />

  </>;
}
