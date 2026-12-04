// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '77f6a61a84de',
  _shared: '782e5516014e',
  alibaba: '60fa3ddfa03b',
  anthropic: '15725edef589',
  azure: '4d5cd793a9be',
  bedrock: '6e18446a2307',
  cerebras: '3d1791f44631',
  cohere: '5ebbc072d8df',
  deepseek: '07274d05b543',
  googleai: '00999cc7ab6a',
  groq: 'a4a7c341fd8f',
  lmstudio: 'c529487a419d',
  localai: '9d09fca3fc9c',
  metaai: '989efb050fb5',
  mistral: '954d5b3669dd',
  modular: 'aef23bf9002d',
  moonshot: '7c9fa83bb449',
  nvidianim: 'd6c633e4c764',
  ollama: '052de4b6ac3e',
  openai: '01352c7aa316',
  openrouter: '752164f3c94f',
  perplexity: '68034e1356aa',
  sakanaai: 'de71c451b499',
  togetherai: '6c0ec4eb5b51',
  xai: '843fe22c6407',
  zai: '41c8324bb983',
} as const satisfies LlmsDefsVersions;
