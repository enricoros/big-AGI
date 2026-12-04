import * as React from 'react';

import type { DModelsServiceId } from '~/common/stores/llms/llms.service.types';
import { FormSelectAutoControl } from '~/common/components/forms/FormSelectAutoControl';

import type { DT2IProfileGemini, GeminiImageAspectRatio, GeminiImageSize } from '../../t2i.types';
import { useGeminiImageModels } from './gemini.models';


export function GeminiSettings(props: {
  profile: DT2IProfileGemini;
  serviceId: DModelsServiceId | null;
  onUpdateProfile: (update: Partial<DT2IProfileGemini>) => void;
}) {

  const { profile, serviceId, onUpdateProfile } = props;

  // the service's image models; the options below follow the resolved (selected or auto) model
  const { models, resolved } = useGeminiImageModels(serviceId, profile.model);

  // handlers - stable, for the memoized rows
  const handleModel = React.useCallback((model: string | undefined) => onUpdateProfile({ model }), [onUpdateProfile]);
  const handleAspectRatio = React.useCallback((aspectRatio: GeminiImageAspectRatio | undefined) => onUpdateProfile({ aspectRatio }), [onUpdateProfile]);
  const handleImageSize = React.useCallback((imageSize: GeminiImageSize | undefined) => onUpdateProfile({ imageSize }), [onUpdateProfile]);

  const modelOptions = React.useMemo(() => models.map(model => ({ value: model.modelRef, label: model.label })), [models]);
  const aspectRatioOptions = React.useMemo(() => resolved.aspectRatios.map(aspectRatio => ({ value: aspectRatio, label: aspectRatio })), [resolved.aspectRatios]);
  const imageSizeOptions = React.useMemo(() => resolved.imageSizes.map(imageSize => ({ value: imageSize, label: imageSize })), [resolved.imageSizes]);

  return <>

    <FormSelectAutoControl
      title='Model'
      options={modelOptions}
      autoLabel={resolved.label} // floats with the service's models
      value={profile.model && profile.model === resolved.modelRef ? profile.model : undefined /* gone from the service: Auto */}
      onChange={handleModel}
    />

    {/* a stored option the resolved model lacks is dropped at generation time - shown as Auto here too */}

    {resolved.aspectRatios.length > 0 && (
      <FormSelectAutoControl
        title='Aspect Ratio'
        options={aspectRatioOptions}
        autoLabel='Model decides'
        value={profile.aspectRatio && resolved.aspectRatios.includes(profile.aspectRatio) ? profile.aspectRatio : undefined}
        onChange={handleAspectRatio}
      />
    )}

    {resolved.imageSizes.length > 1 && (
      <FormSelectAutoControl
        title='Size'
        options={imageSizeOptions}
        autoLabel='Model default, 1K'
        value={profile.imageSize && resolved.imageSizes.includes(profile.imageSize) ? profile.imageSize : undefined}
        onChange={handleImageSize}
      />
    )}

  </>;
}
