// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: 'e88e21efe48a',
  _shared: '315aa80c1991',
  alibaba: '44ff2b199ab1',
  anthropic: 'f5a30a0ff4e6',
  azure: 'f4af4539a1e2',
  bedrock: 'dcc7732efd0c',
  cerebras: 'db3a3fc605c2',
  cohere: '641536a9971e',
  deepseek: '9d9734df04a0',
  googleai: '7d9c9f94b6ae',
  groq: '90ce22ed87ac',
  lmstudio: '8c3f88cc2a6e',
  localai: 'e8a4a6e672f6',
  metaai: '1b8dfe0db2e1',
  mistral: '17dee933468c',
  modular: '9bc28145fed3',
  moonshot: '7c6dd6625346',
  nvidianim: '64d4afdb953f',
  ollama: 'd6233ae78794',
  openai: '3c4c815cf3f2',
  openrouter: '74d3d62a1160',
  perplexity: 'c42f25a56dfb',
  sakanaai: '538ae6463ae3',
  togetherai: '29a24c19aa8d',
  xai: 'd5117b67e11e',
  zai: '84306a008423',
} as const satisfies LlmsDefsVersions;
