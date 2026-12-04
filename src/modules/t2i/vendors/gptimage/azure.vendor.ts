import type { IT2IVendor } from '../IT2IVendor';
import { gptImageModelLabel } from './gptimage.models';


export const T2IVendorAzure: IT2IVendor<'t2i-azure'> = {
  vendorType: 't2i-azure',
  llmVendorId: 'azure',
  name: 'Azure OpenAI',
  description: 'Azure OpenAI Image generation models',
  priority: 30 - 2, // assuming custom Azure OpenAI configs are preferred over OpenAI

  capabilities: {
    imageEditing: true, // GPT Image family
    multiImage: true,
  },

  // placeholder - Azure engines are only created auto-linked (the sync passes the credentials)
  getDefaultCredentials: () => ({
    type: 'llms-service',
    serviceId: '',
  }),

  generatorName: (profile) => gptImageModelLabel(profile.model, 't2i-azure'),
};
