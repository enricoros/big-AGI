// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: 'd651ea38cd89',
  _shared: 'e64f8c7edc0a',
  alibaba: 'ea8f4f9b6301',
  anthropic: '17c108e5a5d4',
  azure: 'd8b09fe0839b',
  bedrock: '578a3c01e0f6',
  cerebras: '3e2e56138b3d',
  cohere: 'af3c2a365452',
  deepseek: 'add03e8a5d99',
  googleai: 'f48e92b72db2',
  groq: 'fd25b1027b36',
  lmstudio: '9e603eea1abb',
  localai: '5cba30cb0888',
  metaai: 'd58ec766e9e7',
  mistral: 'bb8bd5cc763b',
  modular: 'b434c931b0cd',
  moonshot: '5b3a74672426',
  nvidianim: '61e6e4681b69',
  ollama: 'c92d66d0a600',
  openai: 'a487b8c915e0',
  openrouter: '971c6cc2b36d',
  perplexity: 'c3be2ee8cd2e',
  sakanaai: '77f782a05465',
  togetherai: 'd99ad24ecdde',
  xai: '37540c02c08f',
  zai: '76654ec54006',
} as const satisfies LlmsDefsVersions;
