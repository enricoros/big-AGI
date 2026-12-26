import * as React from 'react';

import type { DModelsService, DModelsServiceAccessStatus, DModelsServiceId } from '~/common/stores/llms/llms.service.types';
import type { SiteDocSlug } from '~/common/gen/com.site.docs.slug';

import { InlineError } from '~/common/components/InlineError';

import { findModelVendor, ModelVendorId } from '../vendors/vendors.registry';


// direct imports for all vendor setup components - NOTE: we could lazy load if this becomes a performance issue
import { AlibabaServiceSetup } from '../vendors/alibaba/AlibabaServiceSetup';
import { AnthropicServiceSetup } from '../vendors/anthropic/AnthropicServiceSetup';
import { AzureServiceSetup } from '../vendors/azure/AzureServiceSetup';
import { BedrockServiceSetup } from '../vendors/bedrock/BedrockServiceSetup';
import { CerebrasServiceSetup } from '../vendors/cerebras/CerebrasServiceSetup';
import { CohereServiceSetup } from '../vendors/cohere/CohereServiceSetup';
import { DeepseekAIServiceSetup } from '../vendors/deepseek/DeepseekAIServiceSetup';
import { GeminiServiceSetup } from '../vendors/gemini/GeminiServiceSetup';
import { GroqServiceSetup } from '../vendors/groq/GroqServiceSetup';
import { LMStudioServiceSetup } from '../vendors/lmstudio/LMStudioServiceSetup';
import { LocalAIServiceSetup } from '../vendors/localai/LocalAIServiceSetup';
import { MetaAIServiceSetup } from '../vendors/metaai/MetaAIServiceSetup';
import { MistralServiceSetup } from '../vendors/mistral/MistralServiceSetup';
import { ModularServiceSetup } from '../vendors/modular/ModularServiceSetup';
import { MoonshotServiceSetup } from '../vendors/moonshot/MoonshotServiceSetup';
import { NvidiaNIMServiceSetup } from '../vendors/nvidianim/NvidiaNIMServiceSetup';
import { OllamaServiceSetup } from '../vendors/ollama/OllamaServiceSetup';
import { OpenAIServiceSetup } from '../vendors/openai/OpenAIServiceSetup';
import { OpenRouterServiceSetup } from '../vendors/openrouter/OpenRouterServiceSetup';
import { PerplexityServiceSetup } from '../vendors/perplexity/PerplexityServiceSetup';
import { SakanaAIServiceSetup } from '../vendors/sakanaai/SakanaAIServiceSetup';
import { TogetherAIServiceSetup } from '../vendors/togetherai/TogetherAIServiceSetup';
import { XAIServiceSetup } from '../vendors/xai/XAIServiceSetup';
import { ZAIServiceSetup } from '~/modules/llms/vendors/zai/ZAIServiceSetup';


/**
 * Add to this map to register a new Vendor Setup Component.
 * NOTE: we do it here to only depend on this file (even lazily) and avoid to import all the Components (UI)
 *       code on vendor definitions (which must be lightweight as it impacts boot time).
 */
const vendorSetupComponents: Record<ModelVendorId, React.ComponentType<{ serviceId: DModelsServiceId }>> = {
  alibaba: AlibabaServiceSetup,
  anthropic: AnthropicServiceSetup,
  azure: AzureServiceSetup,
  bedrock: BedrockServiceSetup,
  cerebras: CerebrasServiceSetup,
  cohere: CohereServiceSetup,
  deepseek: DeepseekAIServiceSetup,
  googleai: GeminiServiceSetup,
  groq: GroqServiceSetup,
  lmstudio: LMStudioServiceSetup,
  localai: LocalAIServiceSetup,
  metaai: MetaAIServiceSetup,
  mistral: MistralServiceSetup,
  modular: ModularServiceSetup,
  moonshot: MoonshotServiceSetup,
  nvidianim: NvidiaNIMServiceSetup,
  ollama: OllamaServiceSetup,
  openai: OpenAIServiceSetup,
  openrouter: OpenRouterServiceSetup,
  perplexity: PerplexityServiceSetup,
  sakanaai: SakanaAIServiceSetup,
  togetherai: TogetherAIServiceSetup,
  xai: XAIServiceSetup,
  zai: ZAIServiceSetup,
} as const;


/**
 * Vendor -> big-agi.com/docs setup page. Written out because some ids differ from their slug
 * Record<ModelVendorId, ...> is exhaustive so a new vendor cannot be registered without a docs slug (build-checked via SiteDocSlug).
 */
export const VENDOR_DOCS: Record<ModelVendorId, SiteDocSlug> = {
  alibaba: 'connect-alibaba',
  anthropic: 'connect-anthropic',
  azure: 'connect-azure',
  bedrock: 'connect-bedrock',
  cerebras: 'connect-cerebras',
  cohere: 'connect-cohere',
  deepseek: 'connect-deepseek',
  googleai: 'connect-gemini',
  groq: 'connect-groq',
  lmstudio: 'connect-lmstudio',
  localai: 'connect-localai',
  metaai: 'connect-meta',
  mistral: 'connect-mistral',
  modular: 'connect-modular',
  moonshot: 'connect-moonshot-ai',
  nvidianim: 'connect-nvidia-nim',
  ollama: 'connect-ollama',
  openai: 'connect-openai',
  openrouter: 'connect-openrouter',
  perplexity: 'connect-perplexity',
  sakanaai: 'connect-sakana',
  togetherai: 'connect-together',
  xai: 'connect-xai',
  zai: 'connect-zai',
} as const;

// why a key can call the free models only, and what restores the priced ones: a reason added to the type must be worded here to compile
const _freeModelsOnlyWords: Record<NonNullable<DModelsServiceAccessStatus['freeModelsOnly']>, { what: string, fix: string }> = {
  'free-tier': { what: 'This is a free key: its account has not bought credits', fix: 'add credits' },
  'key-limit-zero': { what: 'This key has a spending limit of $0', fix: 'raise the limit' },
};

/** Words what the vendor told the last listing about the key: the service holds it, as it holds the models of that listing */
function ServiceAccessStatus(props: { accessStatus: DModelsServiceAccessStatus | undefined, vendorName: string }) {
  const { freeModelsOnly, freeRequestsPerDay, modelsListUnavailable } = props.accessStatus || {};

  // the host serves no models list: the listing kept the service's models as they were
  if (modelsListUnavailable === 'http-404' || modelsListUnavailable === 'http-405')
    return <InlineError severity='info' error={
      `This host does not list its models (HTTP ${modelsListUnavailable === 'http-404' ? 404 : 405} on /v1/models), so the models of this service were kept as they were.`
      + ' Use Add Model to add a model by its ID, or check the API Endpoint if the host should list them.'
    } />;

  const words = freeModelsOnly && _freeModelsOnlyWords[freeModelsOnly]; // none for a reason this build does not know
  if (!words) return null;
  return <InlineError severity='warning' error={
    `${words.what}, so the priced models are hidden.`
    + (freeRequestsPerDay ? ` The free models allow ${freeRequestsPerDay.toLocaleString()} requests a day.` : '')
    + ` To use the priced models, ${words.fix} on ${props.vendorName}, then press Models.`
  } />;
}

export function LLMVendorSetup(props: { service: DModelsService }) {
  const vendor = findModelVendor(props.service.vId);
  if (!vendor)
    return 'Configuration issue: Vendor not found for Service ' + props.service.id;

  const SetupComponent = vendorSetupComponents[vendor.id];
  if (!SetupComponent)
    return 'Configuration issue: Setup component not found for vendor ' + vendor.id;

  // a form, for the browser's own Enter: in any field of the setup it presses the submit button, which is 'Models' (SetupFormRefetchButton)
  return (
    <form style={{ display: 'contents' /* the setup's rows stay children of the parent's grid */ }} onSubmit={event => event.preventDefault()}>
      <SetupComponent key={props.service.id} serviceId={props.service.id} />
      <ServiceAccessStatus accessStatus={props.service.accessStatus} vendorName={vendor.name} />
    </form>
  );
}
