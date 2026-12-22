// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: 'f93bfde9671e',
  _shared: '3da821fc6aa9',
  alibaba: 'a7509e51c51c',
  anthropic: '6e0f4736c8bb',
  azure: '86ec1468c9af',
  bedrock: 'd236a30e5d88',
  cerebras: '337a95d8e5d1',
  cohere: '787517b3391c',
  deepseek: '06a1d4974931',
  googleai: '7a7592b809b1',
  groq: '377b5ad73d47',
  lmstudio: '09020e9df6ae',
  localai: '155dfaf6718c',
  metaai: '2ec35a7eb41f',
  mistral: '13243ecff6e2',
  modular: '62004030a253',
  moonshot: '8ad76dea8cec',
  nvidianim: 'c53cbb57d60b',
  ollama: '8e33cb24d1e1',
  openai: '75e3dbace2bd',
  openrouter: '16e8a314a4d3',
  perplexity: '0c6df90be312',
  sakanaai: 'c0d707e3f4ac',
  togetherai: 'aabde49cdb04',
  xai: 'd3b803e798c6',
  zai: '09c66ee012e6',
} as const satisfies LlmsDefsVersions;
