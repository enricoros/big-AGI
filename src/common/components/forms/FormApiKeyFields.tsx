import * as React from 'react';

import { FormSecretField } from './FormSecretField';
import { FormTextField } from './FormTextField';


/**
 * The API key and host fields of an engine that brings its own credentials (voice, transcription, images).
 * The autocomplete ids stay per module: password managers keep what users saved under them.
 */
export function FormApiKeyFields<TCredentials extends { apiKey: string, apiHost?: string }>(props: {
  credentials: TCredentials;
  onUpdate: (credentials: TCredentials) => void;
  keyAutoCompleteId: string;
  keyDescription?: string;
  keyPlaceholder?: string;
  host: 'hidden' | 'optional' | 'required'; // a required host makes the key optional (e.g. a local server)
  hostAutoCompleteId: string;
  hostPlaceholder: string;
}) {

  const { credentials, onUpdate, host } = props;

  return <>

    <FormSecretField
      autoCompleteId={props.keyAutoCompleteId}
      title='API Key'
      description={host === 'required' ? 'Optional' : props.keyDescription}
      placeholder={props.keyPlaceholder}
      value={credentials.apiKey}
      onChange={value => onUpdate({ ...credentials, apiKey: value })}
      required={host !== 'required'}
      startDecorator={credentials.apiKey ? false : undefined}
      inputSx={{ maxWidth: 220 }}
    />

    {host !== 'hidden' && (
      <FormTextField
        autoCompleteId={props.hostAutoCompleteId}
        title='API Host'
        description={host === 'required' ? 'Required' : 'Optional'}
        value={credentials.apiHost ?? ''}
        onChange={text => {
          const { apiHost: _previous, ...rest } = credentials; // a cleared host leaves no key behind
          onUpdate((text ? { ...rest, apiHost: text } : rest) as TCredentials);
        }}
        placeholder={props.hostPlaceholder}
        inputSx={{ maxWidth: 220 }}
      />
    )}

  </>;
}
