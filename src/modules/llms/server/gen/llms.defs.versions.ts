// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '7f56f909bc7e',
  _shared: '2ec3d212bb85',
  alibaba: 'a936ec33a1d4',
  anthropic: '90917cd2114d',
  azure: '166fca2262ed',
  bedrock: '465684ac3c9f',
  cerebras: 'ecf6875f013c',
  cohere: 'd54fae6f2032',
  deepseek: '54d47098d84b',
  googleai: '09e318b6bdd3',
  groq: 'db3a33f167ef',
  lmstudio: '87fdea524a75',
  localai: 'e8e47a596f18',
  metaai: '2481bd9a060f',
  mistral: '16ec2cbae5f0',
  modular: '64ffa656d377',
  moonshot: '49b0c1c7ce31',
  nvidianim: '9a05e44afeed',
  ollama: '519cde0c3b20',
  openai: '9d7d5c1fdcaf',
  openrouter: '3b5c47cb145d',
  perplexity: '5af5d96e7db2',
  sakanaai: '55fadbc61d8d',
  togetherai: '6375298fba2f',
  xai: 'c6ce9153c305',
  zai: 'a33310f04b88',
} as const satisfies LlmsDefsVersions;
