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

  // placeholder - engines are only created auto-linked today (sync passes credentials)
  getDefaultCredentials: () => ({
    type: 'llms-service',
    serviceId: '',
  }),

  // TODO: list the server's image models (the gallery endpoints) instead of a free-text model name

  generatorName: () => 'LocalAI',
};
