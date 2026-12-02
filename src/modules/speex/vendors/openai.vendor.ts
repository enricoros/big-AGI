import type { DOpenAIServiceSettings } from '~/modules/llms/vendors/openai/openai.vendor';
import { llmsIsNativeOpenAIHost } from '~/modules/llms/shared/llm.isomorphic';

import type { ISpeexVendor } from '../ISpeexVendor';
import { SPEEX_DEFAULTS } from '../speex.config';


export const SpeexVendorOpenAI: ISpeexVendor<'openai'> = {
  vendorType: 'openai',
  name: 'OpenAI',
  protocol: 'rpc',
  location: 'cloud',
  priority: 30,

  autoFromLlmVendorIds: [
    // NOTE: azure not tested yet
    // 'azure',    // have ModelVendorId 'azure' also map to OpenAI TTS
    'openai',   // default OpenAI mapping, note that this is
    // more.. ?
  ],

  // auto-link only native OpenAI and not OpenAI-compatible (MiniMax, ChutesAI, self-hosted, ...)
  shouldAutoLinkFromLLMSource: (source) => {
    return llmsIsNativeOpenAIHost((source?.setup as Partial<DOpenAIServiceSettings> | undefined)?.oaiHost?.trim());
  },

  // OpenAI shuts down tts-1, tts-1-hd and gpt-4o-mini-tts; the successor (gpt-realtime-2.1-mini) is Realtime API only, which we do
  // not speak. Compatible hosts keep /v1/audio/speech.
  shutdown: {
    date: '2027-01-06',
    appliesTo: (credentials, linkedSource) => llmsIsNativeOpenAIHost(
      credentials.type === 'api-key' ? credentials.apiHost?.trim()
        : (linkedSource?.setup as Partial<DOpenAIServiceSettings> | undefined)?.oaiHost?.trim(),
    ),
  },

  capabilities: {
    streaming: true,
    voiceListing: false, // hardcoded voice list
    speedControl: true,
    pitchControl: false,
  },

  getDefaultCredentials: () => ({
    type: 'api-key',
    apiKey: '',
  }),

  getDefaultVoice: () => ({
    dialect: 'openai',
    // no ttsModel: Auto
    ttsVoiceId: SPEEX_DEFAULTS.OPENAI_VOICE,
    ttsSpeed: 1.0,
  }),
};
