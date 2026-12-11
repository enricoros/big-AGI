// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '7563f3ab1333',
  _shared: '52bffd2db697',
  alibaba: 'efbd5becfa85',
  anthropic: 'd0ec565d0e50',
  azure: '5ae200561c3f',
  bedrock: 'e919761125b5',
  cerebras: 'd05856d2ae35',
  cohere: '365e401294c7',
  deepseek: '9b3363d3e0f3',
  googleai: 'b90d0d68659e',
  groq: '132ef578b81c',
  lmstudio: '28b199bb483c',
  localai: 'd7b53031bf8b',
  metaai: '791561c13bb6',
  mistral: '8a0cac7a3eb6',
  modular: 'b9c6cd4eaa22',
  moonshot: 'fc0f92c375cb',
  nvidianim: '4b4de652614f',
  ollama: '2564e5deaee6',
  openai: '5816b6382de5',
  openrouter: '5d7c8ad4b8c1',
  perplexity: 'aa771d687709',
  sakanaai: '503d8cc79c6f',
  togetherai: '561e144edd2c',
  vuto: '000000000000',
  xai: 'd0ba8ea81d46',
  zai: 'c5cafaec228d',
} as const satisfies LlmsDefsVersions;
