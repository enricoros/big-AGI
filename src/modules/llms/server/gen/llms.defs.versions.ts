// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '5dac73cb4465',
  _shared: '3da821fc6aa9',
  alibaba: '056b2b84965e',
  anthropic: '6e0f4736c8bb',
  azure: '86ec1468c9af',
  bedrock: 'f7441e43a030',
  cerebras: '87658a901e32',
  cohere: '83b5b3e11cba',
  deepseek: '06a1d4974931',
  googleai: '7a7592b809b1',
  groq: 'e5ad5840ed50',
  lmstudio: '09020e9df6ae',
  localai: '155dfaf6718c',
  metaai: 'd41ae31f1cae',
  mistral: '3be1b104a524',
  modular: '3e66cdf1bd03',
  moonshot: 'ed070d6e272d',
  nvidianim: '1aace2719e7e',
  ollama: '255ae382c18e',
  openai: '75e3dbace2bd',
  openrouter: 'a147b8924ae7',
  perplexity: 'f019b5a0b010',
  sakanaai: 'f3de28885398',
  togetherai: '11f4d57958c9',
  xai: 'd3b803e798c6',
  zai: '49cffb6f502a',
} as const satisfies LlmsDefsVersions;
