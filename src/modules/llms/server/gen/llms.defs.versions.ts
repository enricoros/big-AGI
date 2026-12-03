// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '6fdd3122e30e',
  _shared: '782e5516014e',
  alibaba: 'd79a2baff178',
  anthropic: 'e7b48181e121',
  azure: '8985a8f51a09',
  bedrock: '2028ceeb8eac',
  cerebras: '3d1791f44631',
  cohere: '5ebbc072d8df',
  deepseek: '07274d05b543',
  googleai: '85003476386f',
  groq: 'a4a7c341fd8f',
  lmstudio: 'c529487a419d',
  localai: '9d09fca3fc9c',
  metaai: '989efb050fb5',
  mistral: '954d5b3669dd',
  modular: 'aef23bf9002d',
  moonshot: '7ab9e5484843',
  nvidianim: 'd6c633e4c764',
  ollama: '052de4b6ac3e',
  openai: 'c5c2e7d328c8',
  openrouter: 'c33962defd2d',
  perplexity: '68034e1356aa',
  sakanaai: 'de71c451b499',
  togetherai: '6c0ec4eb5b51',
  xai: '843fe22c6407',
  zai: '41c8324bb983',
} as const satisfies LlmsDefsVersions;
