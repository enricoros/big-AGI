// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '6a3e1893717c',
  _shared: '9a61a2d3c8ad',
  alibaba: '12e8f1bf1d9b',
  anthropic: '6a5859bdfd43',
  azure: '9fdb93f9e69c',
  bedrock: '335b3849f10b',
  cerebras: 'b6e4a6cec759',
  cohere: '8f8f3171a3ef',
  deepseek: 'e4a84c1c2a6f',
  googleai: '608dac3a1b1f',
  groq: '22ce017a7675',
  lmstudio: 'c6ede67cb606',
  localai: 'cd6e8f1ff354',
  metaai: '34ec5ae0b0c3',
  mistral: '5bb8ecc89edf',
  modular: 'e98c5c454dff',
  moonshot: '0b9617654e02',
  nvidianim: '60655e78ec4f',
  ollama: '82211d75bd8d',
  openai: 'c0890d6de71a',
  openrouter: '1d42916a6f93',
  perplexity: '4a8c7761697c',
  sakanaai: 'c5c7e3b05742',
  togetherai: 'eaacc3e82a00',
  xai: '36cda3aefb6d',
  zai: '30411fb46ad8',
} as const satisfies LlmsDefsVersions;
