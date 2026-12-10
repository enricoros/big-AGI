import * as React from 'react';

import { FormControl, Slider, Switch, Typography } from '@mui/joy';

import { FormLabelStart } from '~/common/components/forms/FormLabelStart';
import { FormSelectAutoControl, type FormSelectAutoOption } from '~/common/components/forms/FormSelectAutoControl';
import { modelPickOrAuto } from '~/common/util/modelPickUtils';

import type { DT2IProfileGPTImage, GPTImageBackground, GPTImageModelId, GPTImageOutputFormat, GPTImageQuality, GPTImageSize } from '../../t2i.types';
import { GPT_IMAGE_AUTO, GPT_IMAGE_MODEL_LABELS, GPT_IMAGE_MODELS, gptImageClampQuality, gptImageIs25, gptImageIs26, gptImagePricing, gptImageResolveModel, GPTImageVendorType } from './gptimage.models';


const _SIZES: FormSelectAutoOption<GPTImageSize>[] = [
  { value: '1024x1024', label: '1024 x 1024' },
  { value: '1536x1024', label: '1536 x 1024' },
  { value: '1024x1536', label: '1024 x 1536' },
];

// highest first, as the models are
const _QUALITIES: FormSelectAutoOption<GPTImageQuality>[] = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];
const _QUALITIES_25: FormSelectAutoOption<GPTImageQuality>[] = [ // gpt-image-2.5 and 2.6 add two tiers
  { value: 'max', label: 'Max' },
  { value: 'xhigh', label: 'XHigh' },
  ..._QUALITIES,
];

const _BACKGROUNDS: FormSelectAutoOption<GPTImageBackground>[] = [
  { value: 'transparent', label: 'Transparent' },
];

const _OUTPUT_FORMATS: FormSelectAutoOption<GPTImageOutputFormat>[] = [
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
];

function _labelOf<TValue extends string>(options: readonly FormSelectAutoOption<TValue>[], value: TValue): string | undefined {
  return options.find(option => option.value === value)?.label;
}


/** GPT Image settings (OpenAI, Azure): unset is Auto, see GPT_IMAGE_AUTO. */
export function GPTImageSettings(props: {
  vendorType: GPTImageVendorType;
  profile: DT2IProfileGPTImage;
  advanced: boolean;
  onUpdateProfile: (update: Partial<DT2IProfileGPTImage>) => void;
}) {

  const { vendorType, profile, onUpdateProfile } = props;

  // handlers - stable, for the memoized rows
  const handleModel = React.useCallback((model: GPTImageModelId | undefined) => onUpdateProfile({ model }), [onUpdateProfile]);
  const handleSize = React.useCallback((size: GPTImageSize | undefined) => onUpdateProfile({ size }), [onUpdateProfile]);
  const handleQuality = React.useCallback((quality: GPTImageQuality | undefined) => onUpdateProfile({ quality }), [onUpdateProfile]);
  const handleBackground = React.useCallback((background: GPTImageBackground | undefined) => onUpdateProfile({ background }), [onUpdateProfile]);
  const handleOutputFormat = React.useCallback((outputFormat: GPTImageOutputFormat | undefined) => onUpdateProfile({ outputFormat }), [onUpdateProfile]);

  // the vendor's models by their short names ('2.6 Flare'): the row is titled Model, the section names the vendor
  const modelOptions = React.useMemo(() => GPT_IMAGE_MODELS[vendorType].map((model): FormSelectAutoOption<GPTImageModelId> => ({
    value: model,
    label: GPT_IMAGE_MODEL_LABELS[model].label.replace('GPT Image 2.', '2.'),
    description: GPT_IMAGE_MODEL_LABELS[model].description,
  })), [vendorType]);

  // what the request will use: the picks over the Auto values
  const model = gptImageResolveModel(profile.model, vendorType);
  const { size, quality, background, outputFormat, outputCompression, moderation } = { ...GPT_IMAGE_AUTO, ...profile };
  const qualityOptions = gptImageIs25(model) || gptImageIs26(model) ? _QUALITIES_25 : _QUALITIES;
  const effectiveQuality = gptImageClampQuality(model, quality);

  const isCompressible = outputFormat === 'webp' || outputFormat === 'jpeg';
  const showTransparencyWarning = background === 'transparent' && outputFormat !== 'png' && outputFormat !== 'webp';

  return <>

    <FormSelectAutoControl
      title='Model'
      options={modelOptions}
      autoLabel={_labelOf(modelOptions, GPT_IMAGE_AUTO.model)}
      value={modelPickOrAuto(profile.model, GPT_IMAGE_MODELS[vendorType]) /* a pick the vendor no longer lists shows as Auto */}
      onChange={handleModel}
    />

    <FormSelectAutoControl
      title='Resolution'
      options={_SIZES}
      autoLabel={_labelOf(_SIZES, GPT_IMAGE_AUTO.size)}
      value={profile.size}
      onChange={handleSize}
    />

    <FormSelectAutoControl
      title='Quality'
      description={effectiveQuality !== quality ? `'${quality}' unsupported, using '${effectiveQuality}'` : undefined}
      options={qualityOptions}
      autoLabel={_labelOf(qualityOptions, gptImageClampQuality(model, GPT_IMAGE_AUTO.quality))}
      value={profile.quality && effectiveQuality /* what the model accepts of the pick */}
      onChange={handleQuality}
    />

    <FormSelectAutoControl
      title='Background'
      description={!showTransparencyWarning ? undefined : (
        <Typography level='body-xs' color='warning'>
          Transparent background requires PNG or WebP format
        </Typography>
      )}
      options={_BACKGROUNDS}
      autoLabel='Model decides'
      value={profile.background}
      onChange={handleBackground}
    />

    {props.advanced && (
      <FormSelectAutoControl
        title='File Format'
        options={_OUTPUT_FORMATS}
        autoLabel={_labelOf(_OUTPUT_FORMATS, GPT_IMAGE_AUTO.outputFormat)}
        value={profile.outputFormat}
        onChange={handleOutputFormat}
      />
    )}

    {props.advanced && (
      <FormControl disabled={!isCompressible} orientation='horizontal' sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <FormLabelStart title='File Quality'
                        description={(isCompressible && outputCompression !== 100) ? `${100 - outputCompression}% compression` : 'Uncompressed'} />
        <Slider
          aria-label='File Quality'
          color='neutral'
          disabled={!isCompressible}
          value={!isCompressible ? 0 : outputCompression}
          onChange={(_event, value) => onUpdateProfile({ outputCompression: value === GPT_IMAGE_AUTO.outputCompression ? undefined : value as number })}
          min={5}
          max={100}
          step={5}
          sx={{ width: '180px', mr: 1 }}
        />
      </FormControl>
    )}

    {props.advanced && (
      <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between' }}>
        <FormLabelStart title='Moderation' description='Content filter strictness' />
        <Switch
          checked={moderation === 'auto'}
          onChange={event => onUpdateProfile({ moderation: event.target.checked ? 'auto' : undefined /* Auto is 'low' */ })}
          startDecorator={moderation === 'low' ? 'Less Strict' : 'Standard'}
        />
      </FormControl>
    )}

    {props.advanced && (
      <FormControl orientation='horizontal' sx={{ justifyContent: 'space-between' }}>
        <FormLabelStart title='Cost per Image' tooltip='Output image tokens only - input text and image tokens are billed on top' />
        <Typography>{gptImagePricing(model, effectiveQuality, size)}</Typography>
      </FormControl>
    )}

  </>;
}
