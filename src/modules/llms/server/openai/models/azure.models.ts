import * as z from 'zod/v4';

// import { LLM_IF_NoTemperature, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { LLM_IF_OAI_Chat } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { _knownOpenAIChatModels, llmsFallbackForOpenAIModel } from './openai.models';
import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';

// --- Azure Model ID inference (auto-derived from _knownAzureChatModels) ---
export type LlmsAzureModelId = typeof _knownAzureChatModels[number]['idPrefix'];


/* <upkeep>
 * sources    learn.microsoft.com/en-us/azure/ai-foundry/openai/concepts/model-retirement-schedule for retirements: the
 *            capabilities page lags it. Azure's model names: .../foundry-models/concepts/models-sold-directly-by-azure
 * keys       none: deployments belong to each user's resource, so nothing here can be probed
 * list       the deployments API (/openai/deployments in openai.access.ts), not /v1/models, which lists every model Azure
 *            has. A deployment carries the user's name for it (`id`) and the OpenAI model it runs (`model`)
 * follows    the OpenAI rows: a deployment resolves by its name or its `model` through _knownOpenAIChatModels, else
 *            llmsFallbackForOpenAIModel. An OpenAI row change reaches every Azure deployment, and llms.defs.manifest.ts rolls
 *            azure with openai.models.ts. Rows here are only for Azure's own spellings: most GPT ids match OpenAI's, dots
 *            included, and Azure drops '-latest' from the chat pointers
 * adapters   the params removed below and the azure profile in openai.responsesCreate.ts must agree
 * </upkeep> */


// configuration
/**
 * Azure OpenAI does not support the web_search_preview tool as of 2025-11-18 and since 2025-09-12
 * as such we remove model parameters that enable search.
 * Re-verified 2026-08-17: the Responses how-to still documents only function calling and code_interpreter.
 */
const AZURE_FORCE_DISABLE_WEB_SEARCH_TOOL = true;
/**
 * Azure OpenAI picks the image_generation tool's model by an 'x-ms-oai-image-generation-deployment' request header, which
 * we never send, and has no streaming mode for the tool (#832): the tool cannot work there yet.
 * TODO: send the header, then flip this to false.
 */
const AZURE_FORCE_DISABLE_IMAGE_GENERATION_TOOL = true;


// [Azure]
const _knownAzureChatModels = llmsDefineManualMappings([
  // ... if you have your own models, map them here ...
  //
  // NOTE: the ManualMapping object is similar to ModelDescriptionSchema,
  // with a renamed id field and other flags (isPreview, isLegacy, etc.), only used for
  // a consistent labeling of the model when fromManualMapping is invoked.
  //
  // Example:
  // {
  //   idPrefix: 'my-deployment-name',
  //   label: 'This is THE Model (25.12)',
  //   description: 'Top-tier reasoning.',
  //   contextWindow: 200 * 1024, // 200K tokens
  //   maxCompletionTokens: 8192, // 8K tokens
  //   interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Json, LLM_IF_OAI_Fn, /* <- flags | fixes -> */ LLM_IF_NoTemperature],
  //   chatPrice: { input: 2, output: 6 },
  // },
  //

  // [Azure, 2026-08-17] most GPT-5.x/4.1 ids match OpenAI's exactly (dots included), so they resolve
  // through _knownOpenAIChatModels below. The naming divergence that matters is the ChatGPT Instant pointer,
  // which Microsoft ships as 'gpt-chat-latest' while OpenAI serves it as 'chat-latest' (mapped right below).
  // The chat previews 'gpt-5.3-chat' / 'gpt-5.2-chat' / 'gpt-5.1-chat' / 'gpt-5-chat' (Azure drops OpenAI's
  // '-latest' suffix) get no defs on purpose: they are gone on both sides - shut down on OpenAI (see
  // openAIModelsShutdownDenyList) and 'Retired' on Azure since 2026-05-13/2026-06-29, which per the lifecycle
  // policy means 410 Gone and no new deployments, with 'gpt-chat-latest' as the declared replacement. The
  // capabilities page still lists them (128,000 context / 16,384 max output) - it lags the retirement schedule.
  // https://learn.microsoft.com/en-us/azure/ai-foundry/openai/concepts/model-retirement-schedule
  // https://learn.microsoft.com/en-us/azure/ai-foundry/foundry-models/concepts/models-sold-directly-by-azure
  {
    idPrefix: 'gpt-chat-latest',
    label: 'ChatGPT Instant',
    symLink: 'chat-latest', // -> _knownOpenAIChatModels
  },

  // [Azure] variants: Azure names these differently compared to OpenAI (no dots) - also: obsolete
  {
    idPrefix: 'gpt-35-turbo-16k',
    label: '3.5-Turbo 16k',
    hidden: true, // OLD
    description: 'Fair speed and smarts, large context',
    contextWindow: 16384,
    interfaces: [LLM_IF_OAI_Chat], // as azure doesn't version model id's (in the deployments), let's assume no function calling
  },
  {
    idPrefix: 'gpt-35-turbo',
    label: '3.5-Turbo',
    contextWindow: 4096,
    hidden: true, // OLD
    description: 'Fair speed and smarts',
    interfaces: [LLM_IF_OAI_Chat], // as azure doesn't version model id's (in the deployments), let's assume no function calling
  },

]);


// parser for Azure models - 2025-03-14: verified
const _azureOpenAIDeployment_schema = z.object({
  object: z.literal('deployment'),
  model: z.string(), // the OpenAI model id
  owner: z.string(), // relaxed from z.enum(['organization-owner']) for #774
  id: z.string(), // the deployment name
  status: z.string(), // relaxed from z.enum(['succeeded']) for #744
  // scale_settings: z.object({ ... }), // unused
  created_at: z.number(),
  updated_at: z.number(),
});
type AzureOpenAIDeployment = z.infer<typeof _azureOpenAIDeployment_schema>;

// const _azureOpenAIDeploymentsList_schema = z.object({
//   object: z.literal('list'),
//   data: z.array(_azureOpenAIDeployment_schema),
// });

export function azureParseFromDeploymentsAPI(deploymentsApiResponse: object): AzureOpenAIDeployment[] {
  return z.array(_azureOpenAIDeployment_schema).parse(deploymentsApiResponse);
}


const _azureDenyListPrefix = [
  // unsupported for chat: text embedding models
  'text-embedding-',
] as const;

export function azureDeploymentFilter({ id }: AzureOpenAIDeployment) {
  // filter out models that are not chat models
  return !_azureDenyListPrefix.some(prefix => id.startsWith(prefix));
}


export function azureDeploymentToModelDescription(deployment: AzureOpenAIDeployment): ModelDescriptionSchema {
  const {
    id: deploymentName, // the model ID to invoke on Azure (set by the user during deployment, 'name')
    model: likelyTheOpenAIModel, // the base model that should map to OpenAI
    created_at: modelCreated,
    updated_at: modelUpdated = undefined,
  } = deployment;

  // MAPPING of Deployment -> ModelDescription
  const allModels = [..._knownAzureChatModels, ..._knownOpenAIChatModels];

  /**
   * Fallback: heuristics to map op OpenAI follow:
   *  1. if the name of the model (set by the user) matches exactly a known OpenAI model, use that
   *  2. otherwise match the 'model' field, which SHOULD be the real OpenAI model id
   */
  const isNameAKnownOpenAIModel = !!allModels.find(({ idPrefix: id }) => deploymentName == id);

  const { id: _ignoreThisId, label, hidden: _allVisible, ...restOfModelDescription } = fromManualMapping(
    allModels,
    isNameAKnownOpenAIModel ? deploymentName : likelyTheOpenAIModel,
    modelCreated,
    modelUpdated,
    llmsFallbackForOpenAIModel(isNameAKnownOpenAIModel ? deploymentName : likelyTheOpenAIModel, true),
    true,
  );

  // if the user has set a custom name, show it in the label in addition to the generic OpenAI model name
  const preciseLabel = (deploymentName !== likelyTheOpenAIModel) ?
    `${label} (${deploymentName})` : label;


  // Azure hotfix: remove web search tool if flag is set
  if (AZURE_FORCE_DISABLE_WEB_SEARCH_TOOL && restOfModelDescription.parameterSpecs?.length)
    restOfModelDescription.parameterSpecs = restOfModelDescription.parameterSpecs.filter(({ paramId }) => paramId !== 'llmVndOaiWebSearchContext');

  // Azure hotfix: remove image generation tool if flag is set
  if (AZURE_FORCE_DISABLE_IMAGE_GENERATION_TOOL && restOfModelDescription.parameterSpecs?.length)
    restOfModelDescription.parameterSpecs = restOfModelDescription.parameterSpecs.filter(({ paramId }) => paramId !== 'llmVndOaiImageGeneration');

  // Azure has no processing tiers: drop the OpenAI service tier parameter (the adapters do not send it to Azure either).
  // Persistent reasoning (beta) is verified on OpenAI only.
  if (restOfModelDescription.parameterSpecs?.length)
    restOfModelDescription.parameterSpecs = restOfModelDescription.parameterSpecs.filter(({ paramId }) => paramId !== 'llmVndOaiServiceTier' && paramId !== 'llmVndOaiPersistent');


  return {
    id: deploymentName,
    label: preciseLabel,
    ...restOfModelDescription,
  };
}
