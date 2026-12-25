import type { AixAPI_Access } from '~/modules/aix/server/api/aix.wiretypes';

import { ModelVendorAlibaba } from './alibaba/alibaba.vendor';
import { ModelVendorAnthropic } from './anthropic/anthropic.vendor';
import { ModelVendorAzure } from './azure/azure.vendor';
import { ModelVendorBedrock } from './bedrock/bedrock.vendor';
import { ModelVendorCerebras } from './cerebras/cerebras.vendor';
import { ModelVendorCohere } from './cohere/cohere.vendor';
import { ModelVendorDeepseek } from './deepseek/deepseekai.vendor';
import { ModelVendorGemini } from './gemini/gemini.vendor';
import { ModelVendorGroq } from './groq/groq.vendor';
import { ModelVendorLMStudio } from './lmstudio/lmstudio.vendor';
import { ModelVendorLocalAI } from './localai/localai.vendor';
import { ModelVendorMetaAI } from './metaai/metaai.vendor';
import { ModelVendorMistral } from './mistral/mistral.vendor';
import { ModelVendorModular } from './modular/modular.vendor';
import { ModelVendorMoonshot } from './moonshot/moonshot.vendor';
import { ModelVendorNeuroRouters } from './neurorouters/neurorouters.vendor';
import { ModelVendorNvidiaNIM } from './nvidianim/nvidianim.vendor';
import { ModelVendorOllama } from './ollama/ollama.vendor';
import { ModelVendorOpenAI } from './openai/openai.vendor';
import { ModelVendorOpenRouter } from './openrouter/openrouter.vendor';
import { ModelVendorPerplexity } from './perplexity/perplexity.vendor';
import { ModelVendorSakanaAI } from './sakanaai/sakanaai.vendor';
import { ModelVendorTogetherAI } from './togetherai/togetherai.vendor';
import { ModelVendorXAI } from './xai/xai.vendor';
import { ModelVendorZAI } from './zai/zai.vendor';

import type { IModelVendor } from './IModelVendor';


export type ModelVendorId =
  | 'alibaba'
  | 'anthropic'
  | 'azure'
  | 'bedrock'
  | 'cerebras'
  | 'cohere'
  | 'deepseek'
  | 'googleai'
  | 'groq'
  | 'lmstudio'
  | 'localai'
  | 'metaai'
  | 'mistral'
  | 'modular'
  | 'moonshot'
  | 'neurorouters'
  | 'nvidianim'
  | 'ollama'
  | 'openai'
  | 'openrouter'
  | 'perplexity'
  | 'sakanaai'
  | 'togetherai'
  | 'xai'
  | 'zai'
  ;

/** Global: Vendor Instances Registry (`satisfies` validates keys, TS preserves specific vendor types) **/
const MODEL_VENDOR_REGISTRY = {
  alibaba: ModelVendorAlibaba,
  anthropic: ModelVendorAnthropic,
  azure: ModelVendorAzure,
  bedrock: ModelVendorBedrock,
  cerebras: ModelVendorCerebras,
  cohere: ModelVendorCohere,
  deepseek: ModelVendorDeepseek,
  googleai: ModelVendorGemini,
  groq: ModelVendorGroq,
  lmstudio: ModelVendorLMStudio,
  localai: ModelVendorLocalAI,
  metaai: ModelVendorMetaAI,
  mistral: ModelVendorMistral,
  modular: ModelVendorModular,
  moonshot: ModelVendorMoonshot,
  neurorouters: ModelVendorNeuroRouters,
  nvidianim: ModelVendorNvidiaNIM,
  ollama: ModelVendorOllama,
  openai: ModelVendorOpenAI,
  openrouter: ModelVendorOpenRouter,
  perplexity: ModelVendorPerplexity,
  sakanaai: ModelVendorSakanaAI,
  togetherai: ModelVendorTogetherAI,
  xai: ModelVendorXAI,
  zai: ModelVendorZAI,
} as const satisfies Record<ModelVendorId, IModelVendor>;


// --- Type Helpers - for Id -> concrete type mappings ---
// NOTE: we haven't ported the full system to type inference, this is just a way forward
export type ModelVendorOf<V extends ModelVendorId> = (typeof MODEL_VENDOR_REGISTRY)[V];
export type ModelVendorAccessOf<V extends ModelVendorId> = ModelVendorOf<V> extends IModelVendor<any, infer TAccess> ? TAccess : never;


export function findAllModelVendors(): IModelVendor[] {
  const modelVendors = Object.values(MODEL_VENDOR_REGISTRY);
  modelVendors.sort((a, b) => a.displayRank - b.displayRank);
  return modelVendors;
}

export function findModelVendor<TServiceSettings extends object = {}, TAccess = AixAPI_Access>(
  vendorId?: ModelVendorId,
): IModelVendor<TServiceSettings, TAccess> | null {
  return vendorId ? (MODEL_VENDOR_REGISTRY[vendorId] as IModelVendor<TServiceSettings, TAccess>) ?? null : null;
}

// export function getDefaultModelVendor(): IModelVendor {
//   return MODEL_VENDOR_REGISTRY.openai;
// }