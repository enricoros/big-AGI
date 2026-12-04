import type { IT2IVendor } from '../IT2IVendor';
import { geminiImageModelLabel } from './gemini.models';


export const T2IVendorGemini: IT2IVendor<'t2i-googleai'> = {
  vendorType: 't2i-googleai',
  llmVendorId: 'googleai',
  name: 'Gemini',
  description: 'Gemini Nano Banana image models',
  priority: 35, // below direct OpenAI configs, above OpenRouter

  capabilities: {
    imageEditing: true, // reference images are sent with the prompt (up to 14 on Nano Banana 2.1)
    multiImage: false,  // one image per request - the client fans out instead
  },

  // placeholder - engines are only created auto-linked today (sync passes credentials)
  getDefaultCredentials: () => ({
    type: 'llms-service',
    serviceId: '',
  }),

  generatorName: (profile) => geminiImageModelLabel(profile.model),
};
