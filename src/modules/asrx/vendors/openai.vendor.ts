import type { DOpenAIServiceSettings } from '~/modules/llms/vendors/openai/openai.vendor';
import { llmsIsNativeOpenAIHost } from '~/modules/llms/shared/llm.isomorphic';

import type { IASRxVendor } from '../IASRxVendor';
import { ASRX_DEFAULTS } from '../asrx.config';


export const ASRxVendorOpenAI: IASRxVendor<'openai'> = {
  vendorType: 'openai',
  name: 'OpenAI',
  protocols: new Set(['batch']),
  priority: 20,

  // Auto-link: configured OpenAI LLM service -> ASRx engine sharing the key
  autoFromLlmVendorIds: [
    'openai',
  ],

  // Skip auto-link when oaiHost is set to a non-OpenAI endpoint (OpenAI-compatible
  // proxies usually don't implement /v1/audio/transcriptions), or when the service
  // has no client-side key: transcription is CSF-only, and a server-side env key is
  // unreachable from the browser (no server transcription route, unlike chat/T2I).
  // Users can still add a manual OpenAI engine for either case.
  shouldAutoLinkFromLLMSource: (source) => {
    const setup = source?.setup as Partial<DOpenAIServiceSettings> | undefined;
    return !!setup?.oaiKey && llmsIsNativeOpenAIHost(setup.oaiHost?.trim());
  },

  // TODO: gpt-4o-transcribe-diarize and whisper-1 shut down on 2027-02-26, and OpenAI names no other model for speaker labels
  //       or word timestamps: move both to their successor, or turn them off here, before that date
  capabilities: {
    diarization: true,        // via the gpt-4o-transcribe-diarize model (profile.diarize)
    languageDetection: true,  // gpt-transcribe reports detected ISO codes (languages[]); whisper-1 via verbose_json; gpt-4o-transcribe doesn't report it
    topicDetection: false,
    interimResults: false,    // batch only
    wordTimestamps: true,     // via verbose_json response_format (whisper-1)
  },

  getDefaultCredentials: () => ({
    type: 'api-key',
    apiKey: '',
  }),

  getDefaultProfile: () => ({
    dialect: 'openai',
    // no asrModel: Auto
    // language: undefined -> auto-detect
  }),
};
