// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '4247f816aa73',
  _shared: '2ec3d212bb85',
  alibaba: '45c0ce9c43f8',
  anthropic: '0c2b4300783f',
  azure: '97f335952522',
  bedrock: '491d1f4b95f3',
  cerebras: 'ecf6875f013c',
  cohere: 'ee9c5b9c7276',
  deepseek: '3cb86e091e5b',
  googleai: '9e46167feeff',
  groq: 'b1618bbdf0e2',
  lmstudio: '87fdea524a75',
  localai: 'e8e47a596f18',
  metaai: '59d1dcdbe1ff',
  mistral: '7003003e59ea',
  modular: '8d1e8399c595',
  moonshot: '8e766815e22e',
  nvidianim: 'cca1a9b8d2d8',
  ollama: '519cde0c3b20',
  openai: '0f6afb10f36b',
  openrouter: 'd57c28600c0c',
  perplexity: '61ea5f520229',
  sakanaai: '55fadbc61d8d',
  togetherai: '6375298fba2f',
  xai: '99327de446f7',
  zai: '6c3bf27c9e52',
} as const satisfies LlmsDefsVersions;
