import type { DLocalAIServiceSettings } from '~/modules/llms/vendors/localai/localai.vendor';

import type { IT2IVendor } from '../IT2IVendor';


export const T2IVendorLocalAI: IT2IVendor<'t2i-localai'> = {
  vendorType: 't2i-localai',
  llmVendorId: 'localai',
  name: 'LocalAI',
  description: 'LocalAI\'s models',
  priority: 20, // LocalAI preferred over cloud services, if configured

  capabilities: {
    imageEditing: false,
    multiImage: true,
  },

  ownKey: {
    host: 'required',
    hostPlaceholder: 'http://localhost:8080',
    toServiceSetup: ({ apiKey, apiHost }): Partial<DLocalAIServiceSettings> => ({ localAIKey: apiKey, localAIHost: apiHost ?? '', csf: true }),
  },

  // placeholder - auto-linked engines get their credentials from the sync, own-key ones from '+ Add'
  getDefaultCredentials: () => ({
    type: 'llms-service',
    serviceId: '',
  }),

  // TODO: list the server's image models (the gallery endpoints) instead of a free-text model name

  generatorName: () => 'LocalAI',
};
