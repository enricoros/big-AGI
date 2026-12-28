// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: 'd80825ebf0d1',
  _shared: '58d5d27927a3',
  alibaba: '84a10e28b6aa',
  anthropic: '57f134043e83',
  azure: '4255c6150b1b',
  bedrock: 'c354a41ecfce',
  cerebras: '908c32c0cb4c',
  cohere: 'cd73d20b1176',
  deepseek: 'fc81f794aa19',
  googleai: '3f267e0e2e99',
  groq: '071f208c11d3',
  lmstudio: '65cc03b98657',
  localai: 'e825dcd38bbd',
  metaai: 'e5494ebc9541',
  mistral: '22c552c0245b',
  modular: '74bafc06fe3b',
  moonshot: '4a64f8e825b4',
  nvidianim: 'fd302167d70c',
  ollama: '0ca007589925',
  openai: '3ba159c62106',
  openrouter: 'b273d753cede',
  perplexity: '4f2b7ec6878c',
  sakanaai: 'a0e1465f4091',
  togetherai: '83d69c523ea2',
  xai: 'dbd03f636bab',
  zai: '76d85feb76aa',
} as const satisfies LlmsDefsVersions;
