// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '60f9145c118e',
  _shared: 'b9ff23b03a4b',
  alibaba: '24c7f5792f27',
  anthropic: 'e2aa3a4c4baf',
  azure: 'dd318147f1e7',
  bedrock: '030e843a455a',
  cerebras: 'b3f36e23efe8',
  cohere: 'b707c0d63f17',
  deepseek: '271364f6dfdb',
  googleai: '218c092a61b8',
  groq: 'a68695106c5c',
  lmstudio: '0e4ee5ef7869',
  localai: '42e4baba5a0f',
  metaai: 'e13469c4cfc1',
  mistral: '7423441de02d',
  modular: 'c28b9df4adfb',
  moonshot: '1688ac142810',
  neurorouters: '77c9ef943ba4',
  nvidianim: 'e3b75cad30c0',
  ollama: 'f714f93b2abf',
  openai: 'a7e57862463b',
  openrouter: '389eb6052161',
  perplexity: '7f6adadac0fb',
  sakanaai: '2a6b86f34304',
  togetherai: '2dc4895b7777',
  xai: 'c13d4ae7e0bc',
  zai: '966330bfc240',
} as const satisfies LlmsDefsVersions;
