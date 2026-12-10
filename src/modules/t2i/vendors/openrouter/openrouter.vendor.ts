import type { DOpenRouterServiceSettings } from '~/modules/llms/vendors/openrouter/openrouter.vendor';

import type { IT2IVendor } from '../IT2IVendor';
import { openRouterImageModelLabel } from './openrouter.models';


export const T2IVendorOpenRouter: IT2IVendor<'t2i-openrouter'> = {
  vendorType: 't2i-openrouter',
  llmVendorId: 'openrouter',
  name: 'OpenRouter',
  description: 'OpenRouter Image generation models',
  priority: 40, // below direct OpenAI configs

  capabilities: {
    imageEditing: false, // not through the dedicated image API yet
    multiImage: false,   // most models cap n at 1 - the client fans out instead
  },

  ownKey: {
    toServiceSetup: ({ apiKey }): Partial<DOpenRouterServiceSettings> => ({ oaiKey: apiKey, csf: true }),
  },

  // placeholder - auto-linked engines get their credentials from the sync, own-key ones from '+ Add'
  getDefaultCredentials: () => ({
    type: 'llms-service',
    serviceId: '',
  }),

  generatorName: (profile) => openRouterImageModelLabel(profile.model),
};
