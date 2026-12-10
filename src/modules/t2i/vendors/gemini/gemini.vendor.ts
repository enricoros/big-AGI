import type { DGeminiServiceSettings } from '~/modules/llms/vendors/gemini/gemini.vendor';

import type { IT2IVendor } from '../IT2IVendor';
import { geminiImageModelLabel, geminiImageTasks } from './gemini.models';


export const T2IVendorGemini: IT2IVendor<'t2i-googleai'> = {
  vendorType: 't2i-googleai',
  llmVendorId: 'googleai',
  name: 'Gemini',
  description: 'Gemini Nano Banana image models',
  priority: 35, // below direct OpenAI configs, above OpenRouter

  capabilities: {
    imageEditing: true, // reference images are sent with the prompt (up to 14 on Nano Banana 3 and 2.1)
    multiImage: false,  // one image per request - the client fans out instead
  },

  ownKey: {
    host: 'optional',
    hostPlaceholder: 'https://generativelanguage.googleapis.com',
    toServiceSetup: ({ apiKey, apiHost }): Partial<DGeminiServiceSettings> => ({ geminiKey: apiKey, geminiHost: apiHost ?? '', csf: true }),
  },

  // placeholder - auto-linked engines get their credentials from the sync, own-key ones from '+ Add'
  getDefaultCredentials: () => ({
    type: 'llms-service',
    serviceId: '',
  }),

  generatorName: (profile) => geminiImageModelLabel(profile.model),

  imageTasks: (engine, image, isDirect) => geminiImageTasks(engine.credentials.type === 'llms-service' ? engine.credentials.serviceId : null, image, isDirect),
};
