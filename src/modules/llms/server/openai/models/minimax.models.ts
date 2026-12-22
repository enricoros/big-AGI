import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { llmDevCheckModels_DEV, llmsDefineModels, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * M            M1, M2, M2.1, M2.5, M2.7, M3, M4
 * Highspeed    M2.1, M2.5, M2.7 Highspeed, M4 Highspeed    twice the price, the cache read too from M4 on
 * Flash        M3.1 Flash                      open weights; the retired id MiniMax-M3.1-Flash-Preview is served as it
 * Third-party  DeepSeek-Flash                  DeepSeek V4.1 Flash, at DeepSeek's prices
 * Gone         M2 to M2.7 with their Highspeed, MiniMax-Text-01 and M2-her. OpenRouter lists M2.5 and M2.7; Groq has M2.7
 *
 * M4, M3.1 Flash   think always: 'none' and thinking 'disabled' 400. By level, unset is 'max'. No service_tier
 * M4 Highspeed     M4 in all but speed and price: the same levels, ceiling, images and functions
 * DeepSeek-Flash   thinks unless reasoning_effort is 'none' or thinking 'disabled'; the two disagreeing, thinking wins. The
 *                  build is swapped in place and a dated id 400s, so the label carries it
 * M3           legacy on the price list. reasoning_effort is checked and ignored: 'none' still thinks. Only `thinking: {type:
 *              'disabled'|'adaptive'}` switches it (0 reasoning tokens), and the 'openai' dialect does not send it. Its
 *              thinking comes as <think> in the content, where the others fill reasoning_content
 * M3 and up    images in
 * M1           off the docs' model table and price list, still served, never listed
 * </lineup> */

/* <upkeep>
 * sources    platform.minimax.io/docs/, raw .md on every page: release-notes/models.md, pricing/overview.md, faq/models.md
 *            for retirements, guides/text-models-matrix.md for context, output caps, thinking and sampling per model,
 *            api-reference/text/api/openapi-chat-openai.json for the model enum and media parts; llms.txt for the index
 * keys       MINIMAX_API_KEY
 * hosts      api-us.minimax.io takes the same key, serves M4 and M4 Highspeed only, at 1.5x: here it gets this whole table
 * list       /v1/models gives bare {id, created, owned_by}, omits ids that still answer and keeps retired ones: this table
 *            is the catalog, and the list only adds arrivals. `created` is often a day after the release notes: pubDate
 *            follows the notes, and `created` for a model they skip (M4 Highspeed). A dev build logs unknown and stale ids
 * alive      1 token on /v1/chat/completions. 400 'unknown model' is an id that never was, 404 'no longer available' a
 *            retired one. Ids match in any case
 * probe      an over-large max_completion_tokens 400s with the exact ceiling. An image_url never 400s: compare
 *            prompt_tokens with and without the image, and ask for its color. Unknown fields pass, and so do tool_choice
 *            ('required' and a named function return text on every model), response_format (a json_schema's keys are not
 *            followed), temperature on the M models and service_tier off M3. The 400 for a bad reasoning_effort lists
 *            low to max, yet 'minimal' passes, and 'none' where thinking can be off
 * remove     a retired id moves from the table to _minimaxRetiredIds while /v1/models lists it: without that it comes back
 *            as a '[?]' arrival. An id that answers but is never listed goes in _minimaxUnlistedIds
 * followers  pubDates copied by Fireworks, NVIDIA NIM and Together; the DeepSeek-Flash row copies deepseek.models.ts;
 *            minimaxHeuristic in listModels.dispatch.ts; minimax.models.test.ts, on MiniMax-M4
 * </upkeep> */


// --- MiniMax Model ID inference (auto-derived from _knownMiniMaxModels) ---
export type LlmsMiniMaxModelId = typeof _knownMiniMaxModels[number]['id'];


// MiniMax behind the 'openai' dialect: the international (minimax.io) and mainland hosts
export function minimaxHeuristic(urlOrHost: string | undefined): boolean {
  return !!urlOrHost && (urlOrHost.includes('minimax.io') || minimaxIsMainland(urlOrHost));
}

/** Mainland China API hosts: api.minimax.cn and api.minimaxi.com. They bill in CNY, so the curated USD prices do not apply. */
export function minimaxIsMainland(urlOrHost: string | undefined): boolean {
  return !!urlOrHost && (urlOrHost.includes('minimax.cn') || urlOrHost.includes('minimaxi.com'));
}


type _MiniMaxModelDef = ModelDescriptionSchema & { pubDate: string };

const _IF_Vision_Reasoning = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision];

// the levels of the models that cannot stop thinking
const _PS_Effort: ModelDescriptionSchema['parameterSpecs'] = [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high', 'xhigh', 'max'] }];

// `benchmark` is LMArena text
const _knownMiniMaxModels = llmsDefineModels<_MiniMaxModelDef>()([

  {
    id: 'MiniMax-M4',
    label: 'MiniMax M4',
    pubDate: '20261203',
    description: 'Flagship multimodal MoE (2.74T total, 66B active) for long-horizon coding, tool use and reasoning. 1M context, image and video input, tunable thinking depth.',
    contextWindow: 1000000,
    maxCompletionTokens: 262144, // vendor ceiling; recommends 131072
    interfaces: _IF_Vision_Reasoning,
    parameterSpecs: _PS_Effort,
    chatPrice: { input: 0.80, output: 3.10, cache: { read: 0.05 } },
    benchmark: { cbaElo: 1458 },
  },
  {
    id: 'MiniMax-M4-Highspeed',
    label: 'MiniMax M4 (Highspeed)',
    pubDate: '20261209',
    description: 'MiniMax M4 at 2-3x the output speed and twice the price. 1M context, image and video input, tunable thinking depth. Pay-as-you-go keys only.',
    contextWindow: 1000000,
    maxCompletionTokens: 262144, // vendor ceiling; recommends 131072
    interfaces: _IF_Vision_Reasoning,
    parameterSpecs: _PS_Effort,
    chatPrice: { input: 1.60, output: 6.20, cache: { read: 0.10 } },
    benchmark: { cbaElo: 1458 }, // same weights as MiniMax-M4
  },

  {
    id: 'MiniMax-M3.1-Flash',
    label: 'MiniMax M3.1 Flash',
    pubDate: '20261019',
    description: 'Efficient open-weight M-series model for agentic reasoning, tool use, coding and long-context tasks, natively multimodal (text, image, video input). 1M context, tunable thinking depth.',
    contextWindow: 1000000,
    maxCompletionTokens: 131072, // vendor-recommended; live ceiling is 524288 (512K)
    interfaces: _IF_Vision_Reasoning,
    parameterSpecs: _PS_Effort,
    chatPrice: { input: 0.15, output: 0.60, cache: { read: 0.015 } },
  },

  // = deepseek.models.ts 'deepseek-flash': the build in the label, its date, the levels and the score
  {
    id: 'DeepSeek-Flash',
    label: 'DeepSeek V4.1 Flash (1214)',
    pubDate: '20261214',
    description: 'DeepSeek V4.1 Flash, served by MiniMax: multimodal MoE with native image input, and thinking that can be turned off. 1M context.',
    contextWindow: 1000000,
    maxCompletionTokens: 131072, // house cap; live ceiling is 393216 (384K)
    interfaces: _IF_Vision_Reasoning,
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } }, // the peak card: off-peak is half
    benchmark: { cbaElo: 1474 },
  },

  {
    id: 'MiniMax-M3',
    label: 'MiniMax M3',
    pubDate: '20260601',
    description: 'Previous flagship: coding and agentic reasoning, natively multimodal (text, image, video input). 1M context, 131K max output.',
    contextWindow: 1000000,
    maxCompletionTokens: 131072, // vendor-recommended; live ceiling is 524288 (512K)
    interfaces: _IF_Vision_Reasoning,
    chatPrice: { // the Priority tier (1.5x) is not modeled
      input: [{ upTo: 512000, price: 0.30 }, { upTo: null, price: 0.60 }],
      output: [{ upTo: 512000, price: 1.20 }, { upTo: null, price: 2.40 }],
      cache: { read: [{ upTo: 512000, price: 0.06 }, { upTo: null, price: 0.12 }] },
    },
    benchmark: { cbaElo: 1432 },
    hidden: true,
  },

  {
    id: 'MiniMax-M1',
    label: 'MiniMax M1',
    pubDate: '20250616',
    description: '456B total / 45.9B active MoE with lightning attention. 1M context, 40K max output.',
    contextWindow: 1000000,
    maxCompletionTokens: 40000,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.40, output: 2.20 },
    hidden: true,
  },

]);


// Served but never listed by /v1/models: a still-answering legacy id. Exempt from the stale-defs drift check.
const _minimaxUnlistedIds: string[] = ['MiniMax-M1'] satisfies LlmsMiniMaxModelId[];

// Retired, a 404 on every call, yet still listed by /v1/models: never an arrival. An id leaves once the list drops it.
const _minimaxRetiredIds: string[] = [
  'MiniMax-M2.7', 'MiniMax-M2.7-highspeed', 'MiniMax-M2.5', 'MiniMax-M2.5-highspeed', 'MiniMax-M2.1', 'MiniMax-M2.1-highspeed', 'MiniMax-M2',
];

/**
 * The curated table as-is, plus each listed id the table lacks as a visible '[?]' 0-day arrival with no context window (the
 * NVIDIA NIM convention): the app shows it at once, and the registry sync records and announces it without publishing it.
 * An empty list (the dispatch tolerates a failed or refused /v1/models) yields exactly the curated table.
 */
export function minimaxModelsToModelDescriptions(maybeModels: { id?: unknown }[], mainland: boolean): ModelDescriptionSchema[] {
  const apiIds = maybeModels.map(m => m.id).filter((id): id is string => typeof id === 'string');
  const knownIds = new Set<string>(_knownMiniMaxModels.map(m => m.id));

  // [DEV] drift: unknown arrivals, and stale entries of the table or of the retired list (skipped on an empty list, which
  // is a failed fetch, not a delisting)
  if (Release.IsNodeDevBuild && apiIds.length)
    llmDevCheckModels_DEV('MiniMax', apiIds, [...knownIds, ..._minimaxRetiredIds], { ignoreStale: _minimaxUnlistedIds });

  const arrivals = apiIds
    .filter(id => !knownIds.has(id) && !_minimaxRetiredIds.includes(id))
    .map((id): ModelDescriptionSchema => ({
      id,
      label: llmsLabelUncurated(id),
      description: `New MiniMax arrival '${id}', not yet curated - capabilities and context window unverified.`,
      contextWindow: null,
      interfaces: [LLM_IF_OAI_Chat],
    }));

  // mainland: no price rather than a converted one, which would drift with the exchange rate
  const curated = mainland ? _knownMiniMaxModels.map(({ chatPrice, ...model }) => model) : _knownMiniMaxModels;

  // table order is the display order; 0-day arrivals sort last
  return [...curated, ...arrivals];
}
