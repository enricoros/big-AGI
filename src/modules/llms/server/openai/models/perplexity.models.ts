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
 *              Agent API requests ('resp_' ids) and bill by usage.cost: tokens plus $0.0025 per search, with the hidden
 *              system prompt and the search text billed as input and left out of prompt_tokens. The rows keep the Sonar
 *              card of the legacy pages; per 1M reported tokens the bill was near $0.5/$2.5 on Sonar, $0.25/$1 on Sonar
 *              Pro and Sonar Reasoning Pro, $5/$30 on Sonar Deep Research
 * Effort       each id reasons by reasoning_effort; without it, Sonar and Sonar Pro do not reason. Sonar Reasoning Pro
 *              reports no reasoning tokens: they bill as output and count against max_tokens, so a low limit returns an
 *              empty answer
 * Functions    Sonar Pro, Sonar Reasoning Pro and Sonar Deep Research call them, streamed too, and read the result on
 *              the next turn; Sonar 400s. Not wired
 * search_mode  'academic' and 'sec' add scholarly or sec.gov results to the web ones, on Sonar. 'sec' is not wired
 * </lineup> */

/* <upkeep>
 * sources    docs.perplexity.ai, raw with .md appended (the HTML is MDX): docs/agent-api/migrate-from-sonar/overview for the
 *            Sonar status and how-to for the parameters; docs/legacy/sonar/models/<id> for the card and the context, and
 *            docs/legacy/sonar/filters for the search parameters, pages that llms.txt (the index) and the sitemap omit;
 *            docs/resources/changelog. Nothing publishes what a reformulated request costs, or which model answers it
 * keys       PERPLEXITY_API_KEY
 * list       none for Sonar: these rows are the list. /v1/models lists the Agent API catalog, with prices
 * alive      /chat/completions with max_tokens 16, the floor (the ceiling is 128000), Deep Research included. A retired id
 *            400s with 'deprecated' or 'Invalid model'; a live one answers with a 'resp_' id and a usage.cost off the card
 * pace       Tier 0 takes one request per second, the Agent API's limit: 429 'request_rate_limit_exceeded' above it
 * probe      unknown fields pass. A nonsense value prints the valid ones for reasoning_effort, search_context_size,
 *            search_recency_filter and tool_choice; search_mode answers 'invalid request body' only. Effort shows in
 *            completion_tokens_details.reasoning_tokens, on Sonar Reasoning Pro in output_tokens_cost alone
 * scope      the Agent API (/v1/agent or /v1/responses: effort or model in, typed output, resells other vendors) and the
 *            Orchestrator API (/orchestrator/v1, formerly /router/v1: third-party and open-weight models in the OpenAI,
 *            Anthropic or Gemini request format) are other products, not wired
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


// Parameters, the same on the four ids
// - llmVndOaiEffort: 'minimal' is accepted too; it behaved as 'low' on Sonar, Sonar Pro and Sonar Reasoning Pro
// - llmVndOaiWebSearchContext is OpenAI's control, reused: it sets web_search_options.search_context_size
const SONAR_PAR: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] },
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
    parameterSpecs: SONAR_PAR,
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
