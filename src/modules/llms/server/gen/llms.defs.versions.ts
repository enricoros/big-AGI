// GENERATED FILE - DO NOT EDIT
// Per-vendor model-defs versions, derived from the runtime semantics of the files claimed by
// ../llms.defs.manifest.ts - regenerate with: node tools/develop/gen-llms-defs/generate-llms-defs.mjs
// (next dev / next build regenerate it automatically; commit the result)

import type { ModelVendorId } from '../../vendors/vendors.registry';

export type LlmsDefsVersions = Readonly<Record<ModelVendorId | '_shared' | '_openaiCompat', string>>;

export const LLMS_DEFS_VERSIONS = {
  _openaiCompat: 'f4a8ea3cb31e',
  _shared: '0b21248fa953',
  alibaba: '5f16be79428d',
  anthropic: 'e57c8e78abef',
  azure: '868af56dc8d2',
  bedrock: 'ca511e57f517',
  cerebras: 'a7d1d48d306a',
  cohere: '69eb96bad367',
  deepseek: '06eb425946c2',
  googleai: '87921b383453',
  groq: '4c0b8610084e',
  lmstudio: 'd630e796007c',
  localai: 'ea25b67b52c8',
  metaai: '51ed21859316',
  mistral: 'f65a547bfe0d',
  modular: '955e24775e7e',
  moonshot: '9ed5331b28b8',
  nvidianim: '97ef76e4b7e0',
  ollama: '318fc490ff3e',
  openai: '48db9fc7e955',
  openrouter: '2da3c8022a60',
  perplexity: 'b5ed4433938d',
  sakanaai: 'dda6c4c85c14',
  togetherai: '03610fac6998',
  xai: 'c108dfdfe35c',
  zai: '0089f66ee92c',
} as const satisfies LlmsDefsVersions;
