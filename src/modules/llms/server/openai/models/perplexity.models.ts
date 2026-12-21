import type { ModelDescriptionSchema } from '../../llm.server.types';
import { createVariantInjector, ModelVariantMap } from '../../llm.server.variants';
import { llmsDefineModels } from '../../models.mappings';

import { LLM_IF_HOTFIX_NoStream, LLM_IF_OAI_Chat, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';


/* <lineup>
 * Search       Sonar, Sonar Pro
 * Reasoning    Sonar Reasoning Pro
 * Research     Sonar Deep Research
 * Gone         Sonar Reasoning and R1 1776, whose successor is Sonar Reasoning Pro; the llama-3.1-sonar-*-128k-online ids
 *
 * All four     Sonar Chat Completions support ended on 2026-09-27. Requests to these ids, streaming too, are reformulated as
 *              Agent API requests ('resp_' ids) and bill by usage.cost, not by the Sonar card in the rows, kept as an estimate
 * </lineup> */

/* <upkeep>
 * sources    docs.perplexity.ai, raw with .md appended (the HTML is MDX): docs/agent-api/migrate-from-sonar/overview for the
 *            Sonar status, where the old model pages and api-reference/sonar-post redirect; docs/resources/changelog;
 *            llms.txt, the index. No model enum, no context per model and no Sonar card are published anymore, the card
 *            not even on docs/getting-started/pricing
 * keys       PERPLEXITY_API_KEY
 * list       none: these rows are the list
 * alive      /chat/completions with max_tokens >= 16. A retired id 400s with 'deprecated' or 'Invalid model'; a live one
 *            answers with a 'resp_' id and a usage.cost off the card
 * scope      the Agent API (/v1/agent: preset and input in, typed output, resells other vendors) and the Orchestrator API
 *            (/router/v1, formerly Gateway: open-weight and third-party models) are other products, not wired
 * followers  the Perplexity block in openai.chatCompletions.ts (effort, search mode, date filter, role hotfixes); usage.cost
 *            in openai.parser.ts; names (prettyShortChatModelName)
 * </upkeep> */


// --- Perplexity Model ID inference (auto-derived from _knownPerplexityChatModels) ---
export type LlmsPerplexityModelId = typeof _knownPerplexityChatModels[number]['id'];


// configuration
const PERPLEXITY_ENABLE_VARIANTS = false;


// Perplexity Model Variants (variants appear before base model)
const _hardcodedPerplexityVariants: ModelVariantMap = !PERPLEXITY_ENABLE_VARIANTS ? {} : {

  'sonar-deep-research': {
    idVariant: 'academic',
    label: 'Sonar Deep Research (Academic)',
    description: 'Expert-level research model with academic sources only. Searches scholarly databases, peer-reviewed papers, and academic publications. 128k context.',
    interfaces: [
      LLM_IF_HOTFIX_NoStream, // seems to be required for medium/academic
      LLM_IF_OAI_Chat, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision,
    ],
    parameterSpecs: [
      // Fixed parameters for academic search
      { paramId: 'llmVndOaiWebSearchContext', initialValue: 'medium', hidden: true },
      { paramId: 'llmVndPerplexitySearchMode', initialValue: 'academic', hidden: true },
      // Free parameters
      { paramId: 'llmVndPerplexityDateFilter' },
    ],
  },

};


// Parameters - llmVndOaiWebSearchContext is OpenAI's control, reused: it sets web_search_options.search_context_size
const SONAR_PAR: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndOaiWebSearchContext', initialValue: 'low' },
  { paramId: 'llmVndPerplexitySearchMode' },
  { paramId: 'llmVndPerplexityDateFilter' },
];


type _PerplexityModelDef = ModelDescriptionSchema & { pubDate: string };

const _knownPerplexityChatModels = llmsDefineModels<_PerplexityModelDef>()([

  {
    id: 'sonar-deep-research',
    label: 'Sonar Deep Research',
    pubDate: '20250214',
    description: 'Expert-level research model for exhaustive searches and comprehensive reports. 128k context.',
    contextWindow: 128000,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    parameterSpecs: [
      { paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] },
      ...SONAR_PAR,
    ],
    chatPrice: { input: 2, output: 8 },
  },
  {
    id: 'sonar-reasoning-pro',
    label: 'Sonar Reasoning Pro',
    pubDate: '20250218',
    description: 'Premier reasoning model with enhanced multi-step Chain of Thought. 128k context.',
    contextWindow: 128000,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    parameterSpecs: SONAR_PAR,
    chatPrice: { input: 2, output: 8 },
  },
  {
    id: 'sonar-pro',
    label: 'Sonar Pro',
    pubDate: '20250121',
    description: 'Advanced search model for complex queries and deep content understanding. 200k context.',
    contextWindow: 200000,
    maxCompletionTokens: 8000,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision],
    parameterSpecs: SONAR_PAR,
    chatPrice: { input: 3, output: 15 },
  },
  {
    id: 'sonar',
    label: 'Sonar',
    pubDate: '20250121',
    description: 'Lightweight, cost-effective search model for quick, grounded answers. 128k context.',
    contextWindow: 128000,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision],
    parameterSpecs: SONAR_PAR,
    chatPrice: { input: 1, output: 1 },
  },

]);


export function perplexityHardcodedModelDescriptions() {
  return _knownPerplexityChatModels;
}

export function perplexityInjectVariants(acc: ModelDescriptionSchema[], model: ModelDescriptionSchema): ModelDescriptionSchema[] {
  return createVariantInjector(_hardcodedPerplexityVariants, 'before')(acc, model);
}
