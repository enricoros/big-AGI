import type { ImagineArtAccessSchema } from '~/modules/llms/server/imagineart/imagineart.access';

import type { IT2IVendor } from '../IT2IVendor';
import { imagineArtImageModelLabel } from './imagineart.models';


export const T2IVendorImagineArt: IT2IVendor<'t2i-imagineart'> = {
  vendorType: 't2i-imagineart',
  llmVendorId: 'imagineart', // image-only: no AI service carries this id, so no engine auto-links from one
  name: 'ImagineArt',
  description: 'ImagineArt image generation models',
  priority: 45, // below the direct OpenAI, Google and OpenRouter engines

  capabilities: {
    imageEditing: false, // its edit model takes public image URLs, not the inline images the chat carries
    multiImage: false,   // one image per generation - the client fans out instead
  },

  ownKey: {
    host: 'optional',
    hostPlaceholder: 'https://api.imagine.art',
    // no AI service to set up: the key builds the access directly, and requests go through the server route
    toAccess: ({ apiKey, apiHost }): ImagineArtAccessSchema => ({
      dialect: 'imagineart',
      clientSideFetch: false,
      imagineArtKey: apiKey,
      imagineArtHost: apiHost ?? '',
    }),
  },

  // placeholder - an own-key engine gets its credentials from '+ Add'; nothing auto-links here
  getDefaultCredentials: () => ({
    type: 'api-key',
    apiKey: '',
  }),

  generatorName: (profile) => imagineArtImageModelLabel(profile.model),
};
