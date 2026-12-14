// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: '32ea588373f7',
  _shared: '71b571523e7b',
  alibaba: '095b14846a0e',
  anthropic: 'def5a671f6d1',
  azure: '0301959dc920',
  bedrock: '9b8fb973a29d',
  cerebras: 'dba3afa676c3',
  cohere: '3dd247c09a22',
  deepseek: 'f17f72713d1b',
  googleai: 'e4d32c8cd477',
  groq: 'f7181a7239b9',
  lmstudio: '2836dae7c435',
  localai: '1f08c90b1e40',
  metaai: 'f5f6452d29f7',
  mistral: 'b410453e8ed1',
  modular: '3bb0c402c138',
  moonshot: '0241ef160210',
  nvidianim: 'c1f96576449e',
  ollama: '44583bacd8d7',
  openai: '8a74702af40b',
  openrouter: '37b083a0d8c7',
  perplexity: '8a2ca42f8d34',
  sakanaai: 'c4c2ab998252',
  togetherai: 'c5498502c63e',
  xai: '25da60f9e796',
  zai: 'd51180fff531',
} as const satisfies LlmsDefsVersions;
