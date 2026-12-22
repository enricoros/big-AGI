import * as z from 'zod/v4';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters';
import { LLM_IF_ANT_PromptCaching, LLM_IF_ANT_ToolsSearch, LLM_IF_NoTemperature, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema, OrtVendorLookupResult } from '../llm.server.types';
import { createVariantInjector, ModelVariantMap } from '../llm.server.variants';
import { formatPubDate, llmDevCheckModels_DEV, llmsDefineModels } from '../models.mappings';


/* <lineup>
 * Fable        5 -> 5.1 -> 5.2                   classifiers refuse (stop_reason 'refusal'); 30-day retention required, no ZDR
 * Mythos       5 -> 5.1 -> 5.2                   Fable's twin for approved organizations only: 404 elsewhere; listed on OpenRouter, 404 too
 * Opus         4.1 -> 4.5 -> 4.6 -> 4.7 -> 4.8 -> 5 -> 5.5 -> 5.6
 * Sonnet       4.5 -> 4.6 -> 5 -> 5.5 -> 5.6
 * Haiku        4.5 -> 5.5
 * Gone         Claude 2, 3, 3.5, 3.7 and 4; Sonnet 4 and 3 Haiku are gone from Bedrock too
 *
 * Retired      Sonnet 4.5, which Bedrock and OpenRouter serve, and Opus 4.1, which Bedrock and Vertex AI serve: hidden rows
 * 5.6          the thinking summary arrives whole, once the thinking ends; Opus 5.6 requires 30-day retention, as Fable
 * Fable, Mythos, Opus 5.5 and 5.6, Sonnet 5.6   think always: 'disabled', 'between_tools' and budget_tokens 400
 * Opus 5, Sonnet 5.5, Haiku 5.5   think by default: one row with a Thinking switch, off at effort 'high' or below only.
 *              Sonnet 5.5 turns it off with 'between_tools', as 'disabled' 400s there
 * Sonnet 5, 4.6 to 4.8   a row without thinking, and an (Adaptive) variant
 * 4.7 and up   adaptive thinking only; the larger tokenizer (tokens.approximate.ts), Haiku 5.5 counts 1.3-1.6x Haiku 4.5
 * 4.6 and up   dynamic web tools and the Code Sandbox (ANT_TOOLS_DYNAMIC); ids without a date
 * 4.5, 4.1     thinking by budget, in a (Thinking) variant; effort on Opus 4.5 only
 * Effort       the default is 'high' on Fable, Opus 5 and Sonnet 5.5, 'medium' on Opus 5.5 and 5.6, Sonnet 5.6 and Haiku 5.5
 * Fast mode    fast_2x on Fable and Mythos 5.2, Opus 5.5, and Opus 5 by waitlist. Opus 5.6 has it on Google Cloud only: here it
 *              refuses speed 'fast', as Sonnet 5.6, Opus 4.7 and 4.8 do; Opus 4.6 takes it and runs at standard speed and price
 * Caching      a prompt caches from 512 tokens on Fable, Opus 5 and up, Sonnet 5.5 and up, Haiku 5.5; from 1,024 on Sonnet 5, Opus 4.8
 * </lineup> */

/* <upkeep>
 * sources    platform.claude.com/docs/en/<page>.md: release-notes/overview, about-claude/{models/overview,pricing,model-deprecations},
 *            models/<model>/{overview,whats-new-<model>,migration-guide} (as opus-5-6), build-with-claude/{effort,thinking,fast-mode,
 *            preserved-thinking}, agents-and-tools/tool-use/tool-reference. Without .md if it fails; claude.com/pricing. pubDate is
 *            the release-note heading; the deprecations page confirms it, as an active model retires tentatively at launch + 1 year
 * schema     github.com/anthropics/anthropic-sdk-typescript, the files named in anthropic.wiretypes.ts
 * keys       ANTHROPIC_API_KEY, of an account older than 2026-08-31: the replay rules of newer accounts do not show on it.
 *            OPENROUTER_API_KEY. BEDROCK_BEARER_TOKEN, or BEDROCK_ACCESS_KEY_ID and BEDROCK_SECRET_ACCESS_KEY: 403 on every
 *            Claude above 4.6
 * list       GET /v1/models, with x-api-key and anthropic-version: 2023-06-01: limits, effort levels, thinking types, server tools
 *            and lifecycle per model. Its limits override our rows (llmsAntFuseModelKnowledge); the DEV check
 *            (llmsAntValidateModelDefs_DEV) prints the ids, limits and levels that differ, and a deprecation until the row's
 *            description gives its date. created_at can precede the announcement by days
 * alive      1 token. Mythos 404s without access; a Bedrock 403 'not available for this account' means that the model exists
 * probe      temperature 1 passes from 4.7 up, top_p 0.99 on Haiku 5.5 and the 5.6 models: test sampling with other values. On a
 *            new model, probe the thinking types and forced tool_choice, as the adapter's id regexes assume them per family.
 *            count_tokens compares tokenizers. Effort needs a hard prompt: on an easy one Opus 5.6 does not think below 'high'
 * remove     ids that our key does not list stay in ignoreStale (llmsAntValidateModelDefs_DEV): Mythos, and the retired rows
 * followers  Bedrock (llmBedrockFindAnthropicModel and the lists below; familyPrecedence in bedrock.models.ts); OpenRouter
 *            (llmOrtAntLookup_ThinkingVariants, the 'anthropic/' branch of openrouter.models.ts); Auto picks; the id regexes of
 *            anthropic.messageCreate.ts and the models of its test; the fast-mode models on `speed` in anthropic.wiretypes.ts;
 *            _CLAUDE_NEW_TOKENIZER_RE; _prettyAnthropicModelName; the models named on llmVndAntThinkingBudget in llms.parameters.ts
 * tools      protocol lab on a new model: `chain anthropic-messages reason --model <id> --live`. `search` sends no thinking,
 *            so no drop_block, and turn 2 400s on Fable 5.2 and the 5.6 models; Fable 5.2 and Sonnet 5.6 can refuse
 *            `kitchen-sink` (reasoning_extraction). tools/develop/aix-anthropic-eviscerate probes the hosted tools
 * </upkeep> */


const DEV_DEBUG_ANTHROPIC_MODELS = (Release.TenantSlug as any) === 'staging' /* ALSO IN STAGING! */ || Release.IsNodeDevBuild;


// Interfaces
const IF_4 = [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_ANT_PromptCaching];
const IF_4_R = [...IF_4, LLM_IF_OAI_Reasoning];
const IF_47 = [...IF_4, LLM_IF_NoTemperature]; // 4.7 and up: temperature, top_p and top_k 400
const IF_47_R = [...IF_4_R, LLM_IF_NoTemperature];

// Web search: $10 / 1K searches (web fetch free); result tokens bill as input
const ANT_PRICE_TOOLS: NonNullable<ModelDescriptionSchema['chatPrice']>['tools'] = { webSearch: 10 };


// Parameters
type _ParameterSpecs = NonNullable<ModelDescriptionSchema['parameterSpecs']>;

const ANT_TOOLS: _ParameterSpecs = [
  { paramId: 'llmVndAntSkills' },
  { paramId: 'llmVndAntWebFetch' },
  { paramId: 'llmVndAntWebFetchMaxUses' },
  { paramId: 'llmVndAntWebSearch' },
  { paramId: 'llmVndAntWebSearchMaxUses' },
] as const;

// 4.6 and up: dynamic web filtering and the Code Sandbox - fewer models than run code (kb/modules/AIX-anthropic-code-execution.md)
const ANT_TOOLS_DYNAMIC: _ParameterSpecs = [
  ...ANT_TOOLS,
  { paramId: 'llmVndAntCodeSandbox' },
  { paramId: 'llmVndAntWebDynamic' },
] as const;

const ANT_EFFORT_46 = ['low', 'medium', 'high', 'max'] as const;
const ANT_EFFORT_47 = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/**
 * 4.6 and up: the thinking spec, effort, fast mode where given, and the dynamic tools. `thinking` sets llmVndAntThinkingBudget,
 * whose values llms.parameters.ts documents:
 * - 'adaptive'  hidden at -1: the models that think always, and the (Adaptive) variants
 * - 'switch'    visible at -1: the Thinking switch of the models that think by default
 * - 'off'       hidden at null: the row without thinking of a model that thinks by default
 * - none        no spec: the rows without thinking of 4.6 to 4.8, which do not think by default
 */
const _chatParams = (efforts: readonly string[], thinking?: 'adaptive' | 'switch' | 'off', fastTier?: 'fast_2x'): _ParameterSpecs => [
  ...(!thinking ? [] : [{
    paramId: 'llmVndAntThinkingBudget' as const,
    ...(thinking !== 'switch' && { hidden: true }),
    initialValue: thinking === 'off' ? null : -1,
  }]),
  { paramId: 'llmVndAntEffort', enumValues: [...efforts] },
  ...(!fastTier ? [] : [{ paramId: 'llmVndAntInfSpeed' as const, enumValues: [fastTier] }]),
  ...ANT_TOOLS_DYNAMIC,
];


// a variant inherits what it does not redefine from its model
const _hardcodedAnthropicThinkingVariants: ModelVariantMap & { [id: string]: { idVariant: 'thinking' /* OpenRouter's lookup takes every entry as the thinking variant */ } } = {

  'claude-sonnet-5': {
    idVariant: 'thinking',
    label: 'Claude Sonnet 5 (Adaptive)',
    description: 'Claude Sonnet 5 with adaptive thinking for high-performance coding and agentic workflows',
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    benchmark: { cbaElo: 1461 + 1 }, // 1 (thinking) + claude-sonnet-5-high
  },

  'claude-opus-4-8': {
    idVariant: 'thinking',
    label: 'Claude Opus 4.8 (Adaptive)',
    description: 'Claude Opus 4.8 with adaptive thinking for the most complex reasoning and agentic coding',
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    benchmark: { cbaElo: 1482 }, // claude-opus-4-8-high
  },

  'claude-opus-4-7': {
    idVariant: 'thinking',
    label: 'Claude Opus 4.7 (Adaptive)',
    description: 'Claude Opus 4.7 with adaptive thinking for the most complex reasoning and agentic coding',
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    benchmark: { cbaElo: 1501 }, // claude-opus-4-7-high
  },

  'claude-opus-4-6': {
    idVariant: 'thinking',
    label: 'Claude Opus 4.6 (Adaptive)',
    description: 'Claude Opus 4.6 with adaptive thinking mode for the most complex reasoning and agentic workflows',
    interfaces: [...IF_4_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_46, 'adaptive'),
    benchmark: { cbaElo: 1503 }, // claude-opus-4-6-high
  },

  'claude-sonnet-4-6': {
    idVariant: 'thinking',
    label: 'Claude Sonnet 4.6 (Adaptive)',
    description: 'Claude Sonnet 4.6 with adaptive thinking mode for balanced speed and intelligence',
    interfaces: [...IF_4_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_46, 'adaptive'),
    benchmark: { cbaElo: 1472 + 1 }, // 1 (thinking) + claude-sonnet-4-6
  },

  'claude-opus-4-5-20251101': {
    idVariant: 'thinking',
    label: 'Claude Opus 4.5 (Thinking)',
    description: 'Claude Opus 4.5 with extended thinking mode for complex reasoning and agentic workflows. Deprecated: retires 2027-01-22.',
    interfaces: [...IF_4_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: [
      { paramId: 'llmVndAntThinkingBudget' },
      { paramId: 'llmVndAntEffort', enumValues: ['low', 'medium', 'high'] },
      ...ANT_TOOLS,
    ],
    benchmark: { cbaElo: 1473 }, // claude-opus-4-5-20251101-thinking-32k
    maxCompletionTokens: 32000,
  },

  'claude-sonnet-4-5-20250929': {
    idVariant: 'thinking',
    hidden: true, // retired
    label: 'Claude Sonnet 4.5 (Thinking)',
    description: 'Claude Sonnet 4.5 with extended thinking mode enabled for complex reasoning. Retired November 30, 2026.',
    maxCompletionTokens: 64000,
    interfaces: [...IF_4_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: [
      { paramId: 'llmVndAntThinkingBudget' },
      ...ANT_TOOLS,
    ],
    benchmark: { cbaElo: 1456 }, // claude-sonnet-4-5-20250929-thinking-32k
  },

  'claude-haiku-4-5-20251001': {
    idVariant: 'thinking',
    label: 'Claude Haiku 4.5 (Thinking)',
    description: 'Claude Haiku 4.5 with extended thinking mode - first Haiku model with reasoning capabilities',
    maxCompletionTokens: 64000,
    interfaces: [...IF_4_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: [
      { paramId: 'llmVndAntThinkingBudget' },
      ...ANT_TOOLS,
    ],
    benchmark: { cbaElo: 1414 + 1 }, // 1 (thinking) + claude-haiku-4-5-20251001
  },

  'claude-opus-4-1-20250805': {
    idVariant: 'thinking',
    hidden: true, // retired
    label: 'Claude Opus 4.1 (Thinking)',
    description: 'Claude Opus 4.1 with extended thinking mode enabled for complex reasoning. Retired August 5, 2026.',
    maxCompletionTokens: 32000,
    interfaces: IF_4_R,
    parameterSpecs: [
      { paramId: 'llmVndAntThinkingBudget' },
      ...ANT_TOOLS,
    ],
    benchmark: { cbaElo: 1449 }, // claude-opus-4-1-20250805-thinking-16k
  },

} as const;

export function llmsAntInjectVariants(acc: ModelDescriptionSchema[], model: ModelDescriptionSchema): ModelDescriptionSchema[] {
  return createVariantInjector(_hardcodedAnthropicThinkingVariants, 'before')(acc, model);
}


// --- Anthropic Model ID inference (auto-derived from hardcodedAnthropicModels) ---
export type LlmsAnthropicModelId = typeof hardcodedAnthropicModels[number]['id'];

type _AnthropicModelDef = ModelDescriptionSchema & {
  isLegacy?: boolean,
  benchmark: NonNullable<ModelDescriptionSchema['benchmark']>, // require it, for good practices - if not available, it's inferred
  pubDate: string // make it required for the defs
};

export const hardcodedAnthropicModels = llmsDefineModels<_AnthropicModelDef>()([

  /// Claude 5

  {
    id: 'claude-opus-5-6',
    label: 'Claude Opus 5.6',
    pubDate: '20261221',
    description: 'For long-running agentic coding and knowledge work',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    chatPrice: { input: 4, output: 20, cache: { read: 0.20, write: 5, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1504 + 2 }, // no row on the board: claude-opus-5-5 + 2
  },
  {
    id: 'claude-sonnet-5-6',
    label: 'Claude Sonnet 5.6',
    pubDate: '20261221',
    description: 'Best combination of speed and intelligence',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    chatPrice: { input: 2, output: 10, cache: { read: 0.10, write: 2.50, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1473 + 2 }, // no row on the board: claude-sonnet-5-5 + 2
  },
  {
    id: 'claude-fable-5-2',
    label: 'Claude Fable 5.2',
    pubDate: '20261109',
    description: 'For demanding reasoning and long-horizon agentic work',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive', 'fast_2x'),
    chatPrice: { input: 8, output: 40, cache: { read: 0.20, write: 10, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1507 }, // claude-fable-5-2-max
  },
  {
    id: 'claude-mythos-5-2', // as Fable 5.2 per the docs, fast mode included; 404 to our key
    label: 'Claude Mythos 5.2',
    pubDate: '20261109',
    description: 'Claude Fable 5.2 capabilities - limited availability, for organizations verified through Anthropic programs',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive', 'fast_2x'),
    chatPrice: { input: 8, output: 40, cache: { read: 0.20, write: 10, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1507 + 1 }, // no row on the board: claude-fable-5-2 + 1
  },
  // Measured: ~200 tok/s with thinking off (Haiku 4.5: ~87); at the default effort, ~5s of thinking before a 400-word answer
  {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    pubDate: '20261007',
    description: 'Fastest model, for high-volume and latency-sensitive tasks',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'switch'),
    chatPrice: {
      input: [{ upTo: 100000, price: 0.10 }, { upTo: null, price: 0.50 }],
      output: [{ upTo: 100000, price: 0.50 }, { upTo: null, price: 2.50 }],
      cache: {
        read: [{ upTo: 100000, price: 0.01 }, { upTo: null, price: 0.05 }],
        write: [{ upTo: 100000, price: 0.125 }, { upTo: null, price: 0.625 }],
        duration: 300,
      },
      tools: ANT_PRICE_TOOLS,
    },
    benchmark: { cbaElo: 1422 }, // claude-haiku-5-5-high
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    pubDate: '20260928',
    description: 'Previous Sonnet model, the last that can turn thinking off',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'switch'),
    chatPrice: { input: 2, output: 10, cache: { read: 0.10, write: 2.50, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1473 }, // claude-sonnet-5-5-xhigh
  },
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    pubDate: '20260922',
    description: 'Previous Opus model, with fast mode and without the data retention requirement of Opus 5.6',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive', 'fast_2x'),
    chatPrice: { input: 4, output: 20, cache: { read: 0.20, write: 5, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1504 }, // claude-opus-5-5-high
  },
  {
    id: 'claude-fable-5-1',
    label: 'Claude Fable 5.1',
    pubDate: '20260901',
    description: 'Previous Fable model, for demanding reasoning and long-horizon agentic work',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    chatPrice: { input: 10, output: 50, cache: { read: 0.25, write: 12.50, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1500 }, // claude-fable-5-1-max
  },
  {
    id: 'claude-mythos-5-1', // as Fable 5.1, but replayed thinking is bound to the model only, not to the history
    label: 'Claude Mythos 5.1',
    pubDate: '20260901',
    description: 'Claude Fable 5.1 capabilities with access-program safeguards - limited availability through Project Glasswing',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    chatPrice: { input: 10, output: 50, cache: { read: 0.25, write: 12.50, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1500 + 1 }, // no row on the board: claude-fable-5-1 + 1
  },
  {
    id: 'claude-fable-5',
    label: 'Claude Fable 5',
    pubDate: '20260609',
    description: 'Previous Fable-tier model for the most demanding reasoning and long-horizon agentic work',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    chatPrice: { input: 10, output: 50, cache: { read: 1.00, write: 12.50, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1504 }, // claude-fable-5
  },
  {
    id: 'claude-mythos-5',
    label: 'Claude Mythos 5',
    pubDate: '20260609',
    description: 'Claude Fable 5 capabilities without the safety classifiers - limited availability through Project Glasswing',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'adaptive'),
    chatPrice: { input: 10, output: 50, cache: { read: 1.00, write: 12.50, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1504 + 1 }, // no row on the board: claude-fable-5 + 1
  },
  // One row with a switch, not a variant: at low..high it thinks ~10-35 tokens on short prompts, and off saves ~1.3s to the first
  // token, not cost; who wants it always off duplicates the model (#1223). Docs: tool calls can leak as text on tool-heavy loads
  {
    id: 'claude-opus-5',
    label: 'Claude Opus 5',
    pubDate: '20260724',
    description: 'Previous Opus model, a step-change improvement over Opus 4.8 for complex agentic coding and enterprise work',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47_R, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'switch', 'fast_2x'),
    chatPrice: { input: 5, output: 25, cache: { read: 0.50, write: 6.25, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1490 }, // claude-opus-5-high (also: claude-opus-5-max=1489)
  },
  {
    id: 'claude-sonnet-5',
    label: 'Claude Sonnet 5',
    pubDate: '20260630',
    description: 'Previous Sonnet model, with large gains in coding and agentic tasks over Sonnet 4.6',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47, 'off'), // it thinks by default, so this row turns it off; effort applies at every level
    chatPrice: { input: 2, output: 10, cache: { read: 0.20, write: 2.50, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1461 }, // claude-sonnet-5-high
  },


  /// Claude 4

  {
    id: 'claude-opus-4-8',
    label: 'Claude Opus 4.8',
    pubDate: '20260528',
    description: 'Previous most capable Opus-tier model for complex reasoning and agentic coding',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47),
    chatPrice: { input: 5, output: 25, cache: { read: 0.50, write: 6.25, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1474 }, // claude-opus-4-8
  },
  {
    id: 'claude-opus-4-7',
    label: 'Claude Opus 4.7',
    pubDate: '20260416',
    description: 'Previous most capable model for complex reasoning and agentic coding',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_47, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_47),
    chatPrice: { input: 5, output: 25, cache: { read: 0.50, write: 6.25, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1494 }, // claude-opus-4-7
  },
  {
    id: 'claude-opus-4-6',
    label: 'Claude Opus 4.6',
    pubDate: '20260205',
    description: 'Previous most intelligent model for complex agents and coding, with adaptive thinking',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_4, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_46),
    chatPrice: { input: 5, output: 25, cache: { read: 0.50, write: 6.25, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1496 }, // claude-opus-4-6
  },
  {
    id: 'claude-sonnet-4-6',
    label: 'Claude Sonnet 4.6',
    pubDate: '20260217',
    description: 'Best combination of speed and intelligence for everyday tasks',
    contextWindow: 1_000_000,
    maxCompletionTokens: 128000,
    interfaces: [...IF_4, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: _chatParams(ANT_EFFORT_46),
    chatPrice: { input: 3, output: 15, cache: { read: 0.30, write: 3.75, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1472 }, // claude-sonnet-4-6
  },
  // 2027-01-22: retired on the Claude API. Then a hidden row, as Bedrock serves it until 2027-05-23
  {
    id: 'claude-opus-4-5-20251101',
    label: 'Claude Opus 4.5',
    pubDate: '20251124',
    description: 'Previous Opus model with advanced reasoning for complex agentic workflows. Deprecated: retires 2027-01-22.',
    contextWindow: 200000,
    maxCompletionTokens: 64000,
    interfaces: [...IF_4, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: [
      { paramId: 'llmVndAntEffort', enumValues: ['low', 'medium', 'high'] },
      ...ANT_TOOLS,
    ],
    chatPrice: { input: 5, output: 25, cache: { read: 0.50, write: 6.25, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1469 }, // claude-opus-4-5-20251101
  },
  {
    hidden: true, // retired
    id: 'claude-sonnet-4-5-20250929',
    label: 'Claude Sonnet 4.5 [Retired]',
    pubDate: '20250929',
    description: 'Previous best combination of speed and intelligence for complex agents and coding. Retired November 30, 2026 (except on Bedrock and OpenRouter).',
    contextWindow: 200000,
    maxCompletionTokens: 64000,
    interfaces: [...IF_4, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: ANT_TOOLS,
    chatPrice: { // above 200K: with the 1M context window enabled
      input: [{ upTo: 200000, price: 3 }, { upTo: null, price: 6 }],
      output: [{ upTo: 200000, price: 15 }, { upTo: null, price: 22.50 }],
      cache: {
        read: [{ upTo: 200000, price: 0.30 }, { upTo: null, price: 0.60 }],
        write: [{ upTo: 200000, price: 3.75 }, { upTo: null, price: 7.50 }],
        duration: 300,
      },
      tools: ANT_PRICE_TOOLS,
    },
    benchmark: { cbaElo: 1455 }, // claude-sonnet-4-5-20250929
  },
  {
    id: 'claude-haiku-4-5-20251001',
    label: 'Claude Haiku 4.5',
    pubDate: '20251015',
    description: 'Previous Haiku model, with extended thinking and exceptional speed',
    contextWindow: 200000,
    maxCompletionTokens: 64000,
    interfaces: [...IF_4, LLM_IF_ANT_ToolsSearch],
    parameterSpecs: ANT_TOOLS,
    chatPrice: { input: 1, output: 5, cache: { read: 0.10, write: 1.25, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1414 }, // claude-haiku-4-5-20251001
  },
  {
    hidden: true, // retired
    id: 'claude-opus-4-1-20250805',
    label: 'Claude Opus 4.1 [Retired]',
    pubDate: '20250805',
    description: 'Previous Opus model. Retired August 5, 2026 (except on Bedrock and Vertex AI).',
    contextWindow: 200000,
    maxCompletionTokens: 32000,
    interfaces: IF_4,
    parameterSpecs: ANT_TOOLS,
    chatPrice: { input: 15, output: 75, cache: { read: 1.50, write: 18.75, duration: 300 }, tools: ANT_PRICE_TOOLS },
    benchmark: { cbaElo: 1447 }, // claude-opus-4-1-20250805
    isLegacy: true,
  },
]);


// -- Wire Types --

/**
 * Namespace for the Anthropic API Models List response schema.
 * NOTE: not merged into AIX because of possible circular dependency issues - future work.
 */
export namespace AnthropicWire_API_Models_List {

  const _Supported_schema = z.object({
    supported: z.boolean(),
  });

  const _Capabilities_schema = z.object({
    async_tools: _Supported_schema.nullish(), // a tool_result may be sent later, with status 'running' first
    batch: _Supported_schema.nullish(),
    citations: _Supported_schema.nullish(),
    code_execution: _Supported_schema.nullish(),
    context_management: z.object({
      supported: z.boolean(),
      clear_thinking_20251015: _Supported_schema.nullish(),
      clear_tool_uses_20250919: _Supported_schema.nullish(),
      compact_20260112: _Supported_schema.nullish(),
    }).nullish(),
    effort: z.object({
      supported: z.boolean(),
      low: _Supported_schema.nullish(),
      medium: _Supported_schema.nullish(),
      high: _Supported_schema.nullish(),
      xhigh: _Supported_schema.nullish(), // 4.7 and up
      max: _Supported_schema.nullish(),
    }).nullish(),
    image_input: _Supported_schema.nullish(),
    pdf_input: _Supported_schema.nullish(),
    structured_outputs: _Supported_schema.nullish(),
    // whether the model accepts the server tools; the top-level `code_execution` above is programmatic tool calling
    server_tools: z.object({
      supported: z.boolean(),
      code_execution: _Supported_schema.nullish(),
      web_search: _Supported_schema.nullish(),
    }).nullish(),
    thinking: z.object({
      supported: z.boolean(),
      types: z.object({
        enabled: _Supported_schema.nullish(),
        adaptive: _Supported_schema.nullish(),
        disabled: _Supported_schema.nullish(), // false on Sonnet 5.5, which turns thinking off with 'between_tools'
        between_tools: _Supported_schema.nullish(), // true on Sonnet 5.5 only
      }).nullish(),
    }).nullish(),
  });

  export type ModelObject = z.infer<typeof ModelObject_schema>;
  const ModelObject_schema = z.object({
    type: z.literal('model'),
    id: z.string(),
    display_name: z.string(),
    created_at: z.string(),
    line: z.string().nullish(), // e.g. 'opus', 'haiku'; null for none
    // `number | null`, per the API docs
    max_input_tokens: z.number().nullish(),
    max_tokens: z.number().nullish(),
    capabilities: _Capabilities_schema.nullish(),
    lifecycle: z.string().nullish(), // 'active' | 'deprecated'; a retired model is not listed
    deprecated_at: z.string().nullish(),
    retires_at: z.string().nullish(), // on the Claude API; set once deprecated
  });

  export const Response_schema = z.object({
    data: z.array(ModelObject_schema),
    has_more: z.boolean(),
    first_id: z.string().nullable(),
    last_id: z.string().nullable(),
  });

}


// -- Helper Functions (DEV) --

export function llmsAntValidateModelDefs_DEV(availableModels: AnthropicWire_API_Models_List.ModelObject[]): void {
  if (DEV_DEBUG_ANTHROPIC_MODELS) {
    llmDevCheckModels_DEV('Anthropic', availableModels.map(m => m.id), hardcodedAnthropicModels.map(m => m.id), {
      ignoreStale: ['claude-mythos-5-2', 'claude-mythos-5-1', 'claude-mythos-5', 'claude-sonnet-4-5-20250929', 'claude-opus-4-1-20250805'],
    });
    _llmsAntCheckApiCapabilities_DEV(availableModels);
    _llmsAntCheckInfSpeedTiers_DEV();
  }
}

/** DEV: each fast-mode (llmVndAntInfSpeed) spec must expose exactly ONE price tier via enumValues - the UI renders a binary toggle off the single allowed value (`[0]`). */
function _llmsAntCheckInfSpeedTiers_DEV(): void {
  const specLists: ModelDescriptionSchema['parameterSpecs'][] = [
    ...hardcodedAnthropicModels.map(m => m.parameterSpecs),
    ...Object.values(_hardcodedAnthropicThinkingVariants).map(v => (v as { parameterSpecs?: ModelDescriptionSchema['parameterSpecs'] }).parameterSpecs),
  ];
  for (const specs of specLists) {
    const infSpec = specs?.find(s => s.paramId === 'llmVndAntInfSpeed');
    if (infSpec && infSpec.enumValues?.length !== 1)
      console.log(`[DEV] Anthropic: llmVndAntInfSpeed must expose exactly one tier via enumValues, got [${infSpec.enumValues?.join(',') ?? ''}]`);
  }
}

/**
 * DEV: Compares API-provided values against hardcoded definitions:
 * - lifecycle, maxCompletionTokens, contextWindow, and effort enumValues.
 */
function _llmsAntCheckApiCapabilities_DEV(availableModels: AnthropicWire_API_Models_List.ModelObject[]): void {
  for (const apiModel of availableModels) {
    const hc = hardcodedAnthropicModels.find(m => m.id === apiModel.id);
    if (!hc) {
      continue; // llmDevCheckModels_DEV reports the ids without a row
    }

    // a deprecation is handled once the row gives the date in its description, or is hidden
    const retires = apiModel.retires_at?.slice(0, 10);
    if (apiModel.lifecycle && apiModel.lifecycle !== 'active' && !hc.hidden && !(retires && hc.description.includes(retires)))
      console.log(`[DEV] Anthropic '${apiModel.id}': ${apiModel.lifecycle}, retires ${retires ?? 'on a date not given'} - give the date in its description, or hide it`);

    // maxCompletionTokens mismatch
    if (apiModel.max_tokens && hc.maxCompletionTokens && apiModel.max_tokens !== hc.maxCompletionTokens)
      console.log(`[DEV] Anthropic '${apiModel.id}': maxCompletionTokens mismatch - hardcoded=${hc.maxCompletionTokens}, api=${apiModel.max_tokens}`);

    // contextWindow vs max_input_tokens
    if (apiModel.max_input_tokens && hc.contextWindow !== null && hc.contextWindow !== apiModel.max_input_tokens)
      console.log(`[DEV] Anthropic '${apiModel.id}': contextWindow mismatch - hardcoded=${hc.contextWindow}, api=${apiModel.max_input_tokens}`);

    // effort enumValues mismatch
    if (apiModel.capabilities?.effort?.supported) {
      const apiEffort = (['low', 'medium', 'high', 'xhigh', 'max'] as const).filter(l => apiModel.capabilities?.effort?.[l]?.supported);
      const knownEffortSpec = hc.parameterSpecs?.find(s => s.paramId === 'llmVndAntEffort');
      if (knownEffortSpec?.enumValues) {
        const hardcoded = knownEffortSpec.enumValues.join(',');
        const fromApi = apiEffort.join(',');
        if (hardcoded !== fromApi)
          console.log(`[DEV] Anthropic '${apiModel.id}': effort enumValues mismatch - hardcoded=[${hardcoded}], api=[${fromApi}]`);
      }
    }
  }
}


// -- Helper Functions --

/**
 * Create a placeholder ModelDescriptionSchema for Anthropic models not in the hardcoded list.
 * Uses API-provided capabilities for accurate day-0 support when available.
 */
export function llmsAntCreatePlaceholderModel(model: AnthropicWire_API_Models_List.ModelObject): ModelDescriptionSchema {
  const caps = model.capabilities;

  // Interfaces

  const interfaces: ModelDescriptionSchema['interfaces'] = [
    LLM_IF_OAI_Chat,
    LLM_IF_OAI_Fn,
    LLM_IF_ANT_PromptCaching,
  ];
  if (!caps || caps?.image_input?.supported) interfaces.push(LLM_IF_OAI_Vision);
  if (!caps || caps?.thinking?.supported) interfaces.push(LLM_IF_OAI_Reasoning);

  // ParameterSpecs

  // derive effort enumValues
  const parameterSpecs: ModelDescriptionSchema['parameterSpecs'] = [];
  if (caps?.effort?.supported) {
    const effortValues: string[] = [];
    if (caps.effort.low?.supported) effortValues.push('low');
    if (caps.effort.medium?.supported) effortValues.push('medium');
    if (caps.effort.high?.supported) effortValues.push('high');
    if (caps.effort.xhigh?.supported) effortValues.push('xhigh');
    if (caps.effort.max?.supported) effortValues.push('max');
    if (effortValues.length)
      parameterSpecs.push({ paramId: 'llmVndAntEffort', enumValues: effortValues });
  }

  // derive thinking params
  if (caps?.thinking?.supported) {
    // Adaptive thinking (4.6+) - adaptive on; a visible Thinking switch where 'disabled' is accepted (the editor hides xhigh/max when off)
    if (caps.thinking.types?.adaptive?.supported)
      parameterSpecs.push({ paramId: 'llmVndAntThinkingBudget', hidden: !caps.thinking.types.disabled?.supported, initialValue: -1 });
    // Classic extended thinking
    else if (caps.thinking.types?.enabled?.supported)
      parameterSpecs.push({ paramId: 'llmVndAntThinkingBudget' });
  }

  // +standard tool params
  if (caps?.server_tools?.supported !== false)
    parameterSpecs.push(...ANT_TOOLS);

  const maxInputTokens = model.max_input_tokens;
  const createdAt = model.created_at ? new Date(model.created_at) : undefined;
  return {
    id: model.id,
    idVariant: '::placeholder',
    label: model.display_name,
    created: createdAt ? Math.round(createdAt.getTime() / 1000) : undefined,
    pubDate: formatPubDate(createdAt), // 0-day: use Anthropic API's created_at, or today if unset
    description: 'Newest model, description not available yet.',
    contextWindow: maxInputTokens ?? 200_000, // report API value as-is (no cap for unknown models)
    maxCompletionTokens: model.max_tokens || 32768,
    interfaces,
    parameterSpecs,
  };
}

/**
 * Apply API-provided metadata to a known hardcoded model definition.
 * API data is authoritative for token limits; hardcoded data is kept for
 * pricing, benchmarks, interfaces, and parameter specs, effort levels included.
 */
export function llmsAntFuseModelKnowledge(knownModel: ModelDescriptionSchema, apiModel: AnthropicWire_API_Models_List.ModelObject): ModelDescriptionSchema {
  let updated = knownModel;

  // apply creation time if not set
  if (!updated.created && apiModel.created_at)
    updated = { ...updated, created: Math.round(new Date(apiModel.created_at).getTime() / 1000) };

  // API-authoritative: context window
  if (apiModel.max_input_tokens && apiModel.max_input_tokens !== updated.contextWindow)
    updated = { ...updated, contextWindow: apiModel.max_input_tokens };

  // API-authoritative: max output tokens
  if (apiModel.max_tokens && apiModel.max_tokens !== updated.maxCompletionTokens)
    updated = { ...updated, maxCompletionTokens: apiModel.max_tokens };

  // effort levels are editorial, not taken from the listing: the DEV check reports where the two differ
  return updated;
}

// -- Anthropic-through-Bedrock models lookup --

/** Find a hardcoded Anthropic model definition by its Bedrock model ID. */
export function llmBedrockFindAnthropicModel(bedrockBaseId: string): _AnthropicModelDef | undefined {
  const anthropicId = _llmBedrockToAnthropicModelId(bedrockBaseId);
  if (!anthropicId) return undefined;
  return hardcodedAnthropicModels.find(m => m.id === anthropicId);
}

function _llmBedrockToAnthropicModelId(bedrockBaseId: string): string | undefined {
  if (!bedrockBaseId.startsWith('anthropic.')) return undefined;
  // e.g. anthropic.claude-opus-4-6-v1 -> claude-opus-4-6; anthropic.claude-opus-4-5-20251101-v1:0   -> claude-opus-4-5-20251101
  return bedrockBaseId.slice('anthropic.'.length).replace(/-v\d+(:\d+)?$/, '');
}

// Bedrock supports these interfaces (no Anthropic web tools)
const _BEDROCK_ANT_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
  LLM_IF_ANT_PromptCaching,
  LLM_IF_NoTemperature, // keep: Bedrock rejects temperature for the same models as the direct API ('"temperature" is deprecated for this model.')
] as const);

// Bedrock 400s effort on the 4.5 generation only. Keep in sync with the runtime strip in anthropic.messageCreate.ts, which holds
// the measurement and is the load-bearing half: persisted per-model params and the forced-tool hotfix bypass the parameter specs
const _BEDROCK_EFFORT_REJECTING_MODELS = /claude-(opus|sonnet|haiku)-4-5-\d{8}/;

// Not on Bedrock: llmVndAntInfSpeed ('speed: Extra inputs are not permitted'); llmVndAntSkills, as Bedrock has no code execution
// (docs: agents-and-tools/tool-use/code-execution-tool#platform-availability); llmVndAntWebFetch, as web_fetch_20250910 is not among
// the tool tags Bedrock expects (bash, custom, text_editor, web_search_20250305); llmVndAntWebSearch, a 'Bad Request' although
// web_search_20250305 is among them; and their MaxUses
const _BEDROCK_ANT_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndBedrockAPI', // ours, kept through the strip
  'llmVndAntEffort', // 4.6+ only: filtered per-model in llmBedrockStripAnthropicMDS via _BEDROCK_EFFORT_REJECTING_MODELS
  'llmVndAntThinkingBudget',
] as const satisfies DModelParameterId[]);

/** Strip unsupported interfaces and params from an Anthropic model for Bedrock */
export function llmBedrockStripAnthropicMDS(model: ModelDescriptionSchema): ModelDescriptionSchema {
  if (!model.parameterSpecs && !model.interfaces.some(i => !_BEDROCK_ANT_IF_ALLOWLIST.has(i)))
    return model; // nothing to filter
  return {
    ...model,
    interfaces: model.interfaces.filter(i => _BEDROCK_ANT_IF_ALLOWLIST.has(i)),
    ...(model.parameterSpecs ? {
      parameterSpecs: model.parameterSpecs.filter(spec =>
        _BEDROCK_ANT_PARAM_ALLOWLIST.has(spec.paramId)
        && (spec.paramId !== 'llmVndAntEffort' || !_BEDROCK_EFFORT_REJECTING_MODELS.test(model.id)),
      ),
    } : {}),
  };
}


// -- Anthropic-through-OpenRouter Vendor Lookup --

const _ORT_ANT_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
] as const);
// no llmVndAntInfSpeed: OpenRouter sells fast mode as '-fast' twin ids (openrouter.models.ts)
const _ORT_ANT_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndAntEffort',
  'llmVndAntThinkingBudget',
] as const satisfies DModelParameterId[]);

/**
 * Lookup for OpenRouter: match an OR Anthropic model ID to a known hardcoded model
 * @param orModelName - The model name after stripping 'anthropic/' prefix (e.g. 'claude-4.6-opus')
 */
export function llmOrtAntLookup_ThinkingVariants(orModelName: string): OrtVendorLookupResult | undefined {

  // tokenize the OR name into sorted tokens ['3', '7', 'claude', 'sonnet'], ignoring order, dots vs dashes, date suffixes, and OR-specific tags (e.g. ':beta')
  // sorted lists, not sets: repeated tokens must count, or 'claude-opus-5.5' would collapse onto 'claude-opus-5'
  const orTokens = orModelName.replace(/:.*$/, '').replace(/\./g, '-').replace(/-\d{8}$/, '').split('-').sort().join(' ');

  // find a known model by matching all tokens
  const _knownModel = hardcodedAnthropicModels.find((m) => {
    // tokenize known model name, removing the '...-date' suffix
    const antTokens = m.id.replace(/-\d{8}$/, '').split('-').sort().join(' ');
    return antTokens === orTokens;
  });
  if (!_knownModel) return undefined;

  let model: _AnthropicModelDef = _knownModel;

  // if there's a variant, it must be the thinking variant, so return that
  const thinkingVariant = _hardcodedAnthropicThinkingVariants[model.id];
  if (thinkingVariant && !Array.isArray(thinkingVariant)) {
    const { idVariant: _idV, variantOrder: _vo, ...variantChanges } = thinkingVariant;
    model = { ...model, ...variantChanges };
  }

  const interfaces = model.interfaces.filter((i) => _ORT_ANT_IF_ALLOWLIST.has(i));

  const parameterSpecs = model.parameterSpecs
    ?.filter((spec) => _ORT_ANT_PARAM_ALLOWLIST.has(spec.paramId))
    .map((spec) => ({ ...spec }));

  return { pubDate: model.pubDate, interfaces, parameterSpecs };
}
