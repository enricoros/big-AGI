import * as z from 'zod/v4';

import { LLM_IF_OAI_Chat } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { _knownOpenAIChatModels, llmsFallbackForOpenAIModel } from './openai.models';
import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';

// --- Azure Model ID inference (auto-derived from _knownAzureChatModels) ---
export type LlmsAzureModelId = typeof _knownAzureChatModels[number]['idPrefix'];


/* <upkeep>
 * sources    learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule for retirements, markdown with
 *            `Accept: text/markdown`: the capabilities page lags it. Azure's model names:
 *            .../azure/foundry/foundry-models/concepts/models-sold-directly-by-azure
 * keys       none: deployments belong to each user's resource, so nothing here can be probed
 * list       the deployments API (/openai/deployments in openai.access.ts), not /v1/models, which lists every model Azure
 *            has. A deployment carries the user's name for it (`id`) and the OpenAI model it runs (`model`)
 * follows    the OpenAI rows, by deployment name or `model` (azureDeploymentToModelDescription), else
 *            llmsFallbackForOpenAIModel: an OpenAI row change reaches every Azure deployment, and llms.defs.manifest.ts rolls
 *            azure with openai.models.ts. Rows here are only for Azure's own spellings: most GPT ids match OpenAI's, dots
 *            included, and Azure drops '-latest' from the chat pointers
 * adapters   the params removed below and the azure profile in openai.responsesCreate.ts must agree
 * </upkeep> */


// configuration
/**
 * Azure OpenAI has no web search tool (its Responses how-to documents only function calling and code_interpreter): the
 * parameters that enable search are removed.
 */
const AZURE_FORCE_DISABLE_WEB_SEARCH_TOOL = true;
/**
 * Azure OpenAI picks the image_generation tool's model by an 'x-ms-oai-image-generation-deployment' request header, which
 * we never send, and has no streaming mode for the tool (#832): the tool cannot work there yet.
 * TODO: send the header, then flip this to false.
 */
const AZURE_FORCE_DISABLE_IMAGE_GENERATION_TOOL = true;


// Azure's own spellings. A self-hoster can map deployment names here too, as ManualMapping rows keyed by the deployment name
const _knownAzureChatModels = llmsDefineManualMappings([

  // Azure's name for OpenAI's 'chat-latest'. The chat previews 'gpt-5.3-chat' / 'gpt-5.2-chat' / 'gpt-5.1-chat' /
  // 'gpt-5-chat' get no rows: shut down on OpenAI (openAIModelsShutdownDenyList), retired on Azure (410 Gone, no new
  // deployments), with 'gpt-chat-latest' as the replacement
  {
    idPrefix: 'gpt-chat-latest',
    label: 'ChatGPT Instant',
    symLink: 'chat-latest', // -> _knownOpenAIChatModels
  },

  // Azure spells 3.5 without the dot
  {
    idPrefix: 'gpt-35-turbo-16k',
    label: '3.5-Turbo 16k',
    hidden: true,
    description: 'Fair speed and smarts, large context',
    contextWindow: 16384,
    interfaces: [LLM_IF_OAI_Chat], // deployments name no model version: no function calling assumed
  },
  {
    idPrefix: 'gpt-35-turbo',
    label: '3.5-Turbo',
    contextWindow: 4096,
    hidden: true,
    description: 'Fair speed and smarts',
    interfaces: [LLM_IF_OAI_Chat], // deployments name no model version: no function calling assumed
  },

]);


// one deployment, from the deployments API
const _azureOpenAIDeployment_schema = z.object({
  object: z.literal('deployment'),
  model: z.string(), // the OpenAI model id
  owner: z.string(), // relaxed from z.enum(['organization-owner']) for #774
  id: z.string(), // the deployment name
  status: z.string(), // relaxed from z.enum(['succeeded']) for #744
  created_at: z.number(),
  updated_at: z.number(),
});
type AzureOpenAIDeployment = z.infer<typeof _azureOpenAIDeployment_schema>;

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
   * Resolution against the known models:
   *  1. if the name of the deployment (set by the user) matches a known model exactly, use that
   *  2. otherwise match the 'model' field, which should be the real OpenAI model id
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
