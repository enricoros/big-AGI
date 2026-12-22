// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: 'c2b2e337b7c5',
  _shared: '3da821fc6aa9',
  alibaba: 'a7509e51c51c',
  anthropic: '6e0f4736c8bb',
  azure: '86ec1468c9af',
  bedrock: 'd236a30e5d88',
  cerebras: '337a95d8e5d1',
  cohere: '83b5b3e11cba',
  deepseek: '06a1d4974931',
  googleai: '7a7592b809b1',
  groq: '9a45088c004c',
  lmstudio: '09020e9df6ae',
  localai: '155dfaf6718c',
  metaai: '80986a9b77dd',
  mistral: '40420289a7ec',
  modular: 'f38cf24a950e',
  moonshot: '8ad76dea8cec',
  nvidianim: '3628abf2697f',
  ollama: '255ae382c18e',
  openai: '75e3dbace2bd',
  openrouter: 'e81ebec2d074',
  perplexity: 'f019b5a0b010',
  sakanaai: 'd4ff5a24de74',
  togetherai: 'aabde49cdb04',
  xai: 'd3b803e798c6',
  zai: '8381ab70539c',
} as const satisfies LlmsDefsVersions;
