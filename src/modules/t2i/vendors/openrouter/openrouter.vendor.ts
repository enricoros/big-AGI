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

  // placeholder - engines are only created auto-linked today (sync passes credentials)
  getDefaultCredentials: () => ({
    type: 'llms-service',
    serviceId: '',
  }),

  generatorName: (profile) => openRouterImageModelLabel(profile.model),
};
