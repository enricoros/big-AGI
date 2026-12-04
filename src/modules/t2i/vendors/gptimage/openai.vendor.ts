import type { DOpenAIServiceSettings } from '~/modules/llms/vendors/openai/openai.vendor';
import { llmsIsNativeOpenAIHost } from '~/modules/llms/shared/llm.isomorphic';

import type { IT2IVendor } from '../IT2IVendor';
import { gptImageModelLabel } from './gptimage.models';


export const T2IVendorOpenAI: IT2IVendor<'t2i-openai'> = {
  vendorType: 't2i-openai',
  llmVendorId: 'openai',
  name: 'OpenAI',
  description: 'OpenAI Image generation models',
  priority: 30,

  // Skip auto-link when oaiHost is set to a non-OpenAI endpoint. OpenAI-compatible
  // proxies (ChutesAI, MiniMax, self-hosted, ...) advertise the chat/completions
  // surface but usually don't implement /v1/images/generations.
  shouldAutoLinkFromLLMSource: (source) => {
    return llmsIsNativeOpenAIHost((source?.setup as Partial<DOpenAIServiceSettings> | undefined)?.oaiHost?.trim());
  },

  capabilities: {
    imageEditing: true, // GPT Image family
    multiImage: true,   // up to 10
  },

  ownKey: {
    host: 'optional',
    hostPlaceholder: 'https://api.openai.com',
    toServiceSetup: ({ apiKey, apiHost }): Partial<DOpenAIServiceSettings> => ({ oaiKey: apiKey, oaiHost: apiHost ?? '', csf: true }),
  },

  // placeholder - auto-linked engines get their credentials from the sync, own-key ones from '+ Add'
  getDefaultCredentials: () => ({
    type: 'llms-service',
    serviceId: '',
  }),

  generatorName: (profile) => gptImageModelLabel(profile.model, 't2i-openai'),
};
