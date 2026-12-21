// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '26760da28789',
  _shared: '2ec3d212bb85',
  alibaba: '65f0ab5f68d1',
  anthropic: 'c63b58026cd1',
  azure: 'ec2955628487',
  bedrock: '6a7ea4d87afd',
  cerebras: 'ecf6875f013c',
  cohere: '3cb32f04010b',
  deepseek: '3cb86e091e5b',
  googleai: '9e46167feeff',
  groq: 'da96a6b65812',
  lmstudio: '87fdea524a75',
  localai: 'e8e47a596f18',
  metaai: '59d1dcdbe1ff',
  mistral: '7003003e59ea',
  modular: '8d1e8399c595',
  moonshot: '8e766815e22e',
  nvidianim: 'cca1a9b8d2d8',
  ollama: '519cde0c3b20',
  openai: '75da90a6bb17',
  openrouter: 'e892b23d6d56',
  perplexity: '61ea5f520229',
  sakanaai: '55fadbc61d8d',
  togetherai: '6375298fba2f',
  xai: '99327de446f7',
  zai: '2f1c056c61be',
} as const satisfies LlmsDefsVersions;
