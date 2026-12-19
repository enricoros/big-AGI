import type { DModelsService } from '~/common/stores/llms/llms.service.types';
import type { TextToImageProvider } from '~/common/components/useCapabilities';

import type { DCredentialsApiKey, DT2ICredentials, DT2IEngine, DT2IProfile, DT2IVendorType, T2IImageTask } from '../t2i.types';


/**
 * Descriptions for each T2I Image Generation Vendor.
 * - used for DT2IEngine instances creation, mainly
 *
 * Configuration including credentials and profile are in DT2IEngine instances
 * in the t2i store.
 */
export interface IT2IVendor<TVt extends DT2IVendorType> {
  readonly vendorType: TVt;
  readonly llmVendorId: TextToImageProvider['vendor']; // the AI service vendor: its configured services auto-link an engine, and it names the vendor to the app (icons)
  readonly name: string;
  readonly description: string; // provider description for the UI
  readonly priority: number;  // display/auto-selection priority (lower = higher): localai=20, azure=28, openai=30, googleai=35, openrouter=40, imagineart=45

  // optional secondary qualifier: after the vendor match, return false to skip
  // auto-linking for this specific service. Used e.g. by OpenAI to avoid
  // auto-linking proxies (custom oaiHost) that may not implement /v1/images/generations.
  readonly shouldAutoLinkFromLLMSource?: (source: DModelsService) => boolean;

  // capabilities (informational - for UI rendering and feature gating)
  readonly capabilities: {
    imageEditing: boolean;  // supports image-to-image / editing inputs
    multiImage: boolean;    // supports n > 1 per request
  };

  // own-key engines ('+ Add'): the key form, and the setup of an AI service of llmVendorId that the key makes, so
  // its getTransportAccess builds the access - the same path linked engines take. Requests always go direct.
  // An image-only vendor has no AI service to set up: it builds its access from the key instead (toAccess).
  readonly ownKey?: {
    readonly host?: 'optional' | 'required'; // the host field; a required host makes the key optional (a local server)
    readonly hostPlaceholder?: string;
    readonly toServiceSetup?: (credentials: DCredentialsApiKey) => object;
    readonly toAccess?: (credentials: DCredentialsApiKey) => object;
  };

  // defaults for creating new engines - a new engine's profile is always empty: all Auto

  getDefaultCredentials(): DT2ICredentials<TVt>;

  // UI: generator (painter) display name for a given profile
  generatorName(profile: DT2IProfile<TVt>): string;

  // image tasks (optional): what an engine of this vendor can do to one stored image, given its size and whether the
  // engine connects directly or through the server route
  imageTasks?(this: void, engine: DT2IEngine<TVt>, image: { width?: number, height?: number, bytes?: number }, isDirect: boolean): T2IImageTask[];
}

export type IT2IVendorAny = { [TVt in DT2IVendorType]: IT2IVendor<TVt> }[DT2IVendorType];
