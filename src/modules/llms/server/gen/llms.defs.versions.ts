// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: 'b235780d7f24',
  _shared: '2ec3d212bb85',
  alibaba: 'd1b7df5d74f8',
  anthropic: 'd514a5fc2105',
  azure: 'e0abfd232677',
  bedrock: 'e12a22303e41',
  cerebras: 'ecf6875f013c',
  cohere: '3cb32f04010b',
  deepseek: '3cb86e091e5b',
  googleai: 'e282b4ba83f8',
  groq: 'da96a6b65812',
  lmstudio: '87fdea524a75',
  localai: 'e8e47a596f18',
  metaai: 'f471faf81d8f',
  mistral: 'f81119a10d9a',
  modular: '8d1e8399c595',
  moonshot: '8e766815e22e',
  nvidianim: 'cca1a9b8d2d8',
  ollama: '519cde0c3b20',
  openai: '46d063544126',
  openrouter: 'f23ed8acdde7',
  perplexity: '5af5d96e7db2',
  sakanaai: '55fadbc61d8d',
  togetherai: '6375298fba2f',
  xai: '268d547dfb5a',
  zai: '2f1c056c61be',
} as const satisfies LlmsDefsVersions;
