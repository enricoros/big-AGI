// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: 'e201bdb612b7',
  _shared: 'ae9ac0b594f9',
  alibaba: '575c12497523',
  anthropic: '2eac721c4c6d',
  azure: '9e3f6c2e92e7',
  bedrock: '4dbac28cdb24',
  cerebras: '1744f9bf8f79',
  cohere: '985c75af28ed',
  deepseek: 'cf233e93ad53',
  googleai: '481a28911517',
  groq: '7f069b1c2223',
  lmstudio: '660fa34480f3',
  localai: '82690d37fa3a',
  metaai: '9dd03a9dc45c',
  mistral: '65834e8fb64d',
  modular: '7470082ba343',
  moonshot: '0ef0db57f90f',
  nvidianim: '348a0c38611c',
  ollama: '84ab9f1e4138',
  openai: '22c81cab6d2b',
  openrouter: 'c0f3371f3f5d',
  perplexity: '3072bbae64dd',
  sakanaai: 'fa3f2d60fc8f',
  togetherai: 'b0fe56bdb9a1',
  xai: 'fbdaff87ede3',
  zai: 'daee05917ce1',
} as const satisfies LlmsDefsVersions;
