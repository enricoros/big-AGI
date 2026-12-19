import type { ModelVendorId } from '~/modules/llms/vendors/vendors.registry';

import type { DT2IEngineAny, DT2IVendorType } from '../t2i.types';
import type { IT2IVendor, IT2IVendorAny } from './IT2IVendor';

// vendor imports
import { T2IVendorAzure } from './gptimage/azure.vendor';
import { T2IVendorGemini } from './gemini/gemini.vendor';
import { T2IVendorImagineArt } from './imagineart/imagineart.vendor';
import { T2IVendorLocalAI } from './localai/localai.vendor';
import { T2IVendorOpenAI } from './gptimage/openai.vendor';
import { T2IVendorOpenRouter } from './openrouter/openrouter.vendor';


// registry of T2I Vendors, for engine creation, priority ranking, etc.

const _T2I_VENDOR_REGISTRY: { [key in DT2IVendorType]: IT2IVendor<key> } = {
  't2i-openai': T2IVendorOpenAI,
  't2i-azure': T2IVendorAzure,
  't2i-localai': T2IVendorLocalAI,
  't2i-openrouter': T2IVendorOpenRouter,
  't2i-googleai': T2IVendorGemini,
  't2i-imagineart': T2IVendorImagineArt,
};


// T2I Vendors API

export function t2iListVendors(): IT2IVendorAny[] {
  return Object.values(_T2I_VENDOR_REGISTRY);
}

export function t2iFindVendor<TVt extends DT2IVendorType>(vendorType: TVt): IT2IVendor<TVt> | null {
  return _T2I_VENDOR_REGISTRY[vendorType] ?? null;
}

export function t2iFindVendorForLLMVendor(llmVendorId: ModelVendorId): IT2IVendorAny | null { // an image-only vendor's id matches no service, so it never auto-links
  return Object.values(_T2I_VENDOR_REGISTRY).find(tv => tv.llmVendorId === llmVendorId) ?? null;
}

/** UI: generator (painter) display name for an engine, via its vendor */
export function t2iEngineGeneratorName(engine: DT2IEngineAny): string {
  const vendor = t2iFindVendor(engine.vendorType);
  // the engine's profile matches its vendor by construction
  return vendor ? vendor.generatorName(engine.profile as never) : engine.vendorType;
}
