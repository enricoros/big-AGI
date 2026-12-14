// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '602fd4d44b82',
  _shared: '6e39c2b180d2',
  alibaba: '966f57a08468',
  anthropic: '900db9dfb13f',
  azure: '0763179ffcb1',
  bedrock: '069a95dddca5',
  cerebras: 'dd3a605637a3',
  cohere: 'a09ff3d129ee',
  deepseek: 'b622642554ce',
  googleai: '6d58440ace5e',
  groq: '819510898d72',
  lmstudio: '2eccc8ce59d7',
  localai: 'a6eac72b578b',
  metaai: 'e6fb4751e2ba',
  mistral: 'b456d951fb84',
  modular: '282a92ec89fd',
  moonshot: '7e6fea6c8b1b',
  nvidianim: '574c6df20d8e',
  ollama: '2569233be4a5',
  openai: 'ebfc8db0704d',
  openrouter: 'e4dab09b9038',
  perplexity: '1f3cd21d8681',
  sakanaai: 'b05559b5c2bc',
  togetherai: 'd7dab8a409bd',
  xai: '582a12db6dbe',
  zai: 'b7947e9e10ee',
} as const satisfies LlmsDefsVersions;
