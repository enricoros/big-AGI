import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { llmDevCheckModels_DEV, llmsDefineModels, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * M            M1, M2, M2.1, M2.5, M2.7, M3, M4
 * Flash        M3.1 Flash                      open weights; the retired id MiniMax-M3.1-Flash-Preview is served as it
 * Highspeed    M2.1, M2.5, M2.7 Highspeed      twice the price, the same cache read
 * No row       MiniMax-Text-01 and M2-her answer, unlisted; M2-her takes no functions. MiniMax-01 is dead
 *
 * M4           thinks always, by level; unset is 'max'
 * M3.1 Flash   thinks always: 'none' and thinking 'disabled' 400. By level, unset is 'max'. No service_tier
 * M3           reasoning_effort is accepted and ignored: 'none' still thinks, a bogus value passes. Only `thinking: {type:
 *              'disabled'|'adaptive'}` switches it (0 reasoning tokens), and the 'openai' dialect does not send it
 * M3 and up    images in. M2.x drops an image without an error
 * M2.5, M2.7   closed to new users, retiring on 2026-11-18: gone from the docs' model enum and price list
 * M2, M2.1     off the docs, still listed
 * M1           off the docs' model table and price list, still served, never listed
 * </lineup> */

/* <upkeep>
 * sources    platform.minimax.io/docs/, raw .md on every page: release-notes/models.md, pricing/overview.md,
 *            guides/text-generation.md for context windows, api-reference/text-chat-openai.md for the model enum, the output
 *            caps of each model, thinking, reasoning_split, service_tier and media parts; llms.txt for the index
 * keys       MINIMAX_API_KEY
 * list       /v1/models gives bare {id, created, owned_by} and omits ids that still answer: this table is the catalog, and the
 *            list only adds arrivals. `created` is often a day after the release notes: pubDate follows the docs. A dev build
 *            logs unknown and stale ids
 * alive      1 token on /v1/chat/completions; 400 'unknown model' is dead. Not every id starts with MiniMax- (M2-her)
 * probe      an over-large max_completion_tokens 400s with the exact ceiling (M3 524288, M2.x and M1 196608). An image_url
 *            never 400s: compare prompt_tokens with and without the image. Functions: send tool_choice 'required', as an id
 *            can ignore tools silently (M2-her)
 * remove     a row stays, hidden, while /v1/models lists its id: without it the id comes back as a '[?]' arrival. An id that
 *            answers but is never listed goes in _minimaxUnlistedIds
 * followers  pubDates copied by Fireworks, NVIDIA NIM, Together and Groq; minimaxHeuristic in listModels.dispatch.ts;
 *            minimax.models.test.ts, on MiniMax-M4
 * </upkeep> */


// --- MiniMax Model ID inference (auto-derived from _knownMiniMaxModels) ---
export type LlmsMiniMaxModelId = typeof _knownMiniMaxModels[number]['id'];


// [MiniMax] URL/host heuristic for OpenAI-compatible detection: international (minimax.io) and mainland hosts
export function minimaxHeuristic(urlOrHost: string | undefined): boolean {
  return !!urlOrHost && (urlOrHost.includes('minimax.io') || minimaxIsMainland(urlOrHost));
}

/** Mainland China API hosts: api.minimax.cn and api.minimaxi.com. They bill in CNY, so the curated USD prices do not apply. */
export function minimaxIsMainland(urlOrHost: string | undefined): boolean {
  return !!urlOrHost && (urlOrHost.includes('minimax.cn') || urlOrHost.includes('minimaxi.com'));
}


/**
 * MiniMax curated models - /v1/models returns bare ids (no context/pricing/capabilities) and omits still-served ids, so this
 * table stays the catalog and the live list only adds 0-day arrivals (minimaxModelsToModelDescriptions).
 * - Models: https://platform.minimax.io/docs/release-notes/models.md
 * - Pricing: https://platform.minimax.io/docs/pricing/overview.md
 * - Text generation: https://platform.minimax.io/docs/guides/text-generation.md
 * - OpenAI-compatible reference (model enum, max_completion_tokens caps, thinking/service_tier): https://platform.minimax.io/docs/api-reference/text-chat-openai.md
 * - Updated: 2026-12-04
 */
type _MiniMaxModelDef = ModelDescriptionSchema & { pubDate: string };

const _knownMiniMaxModels = llmsDefineModels<_MiniMaxModelDef>()([

  {
    id: 'MiniMax-M4',
    label: 'MiniMax M4',
    pubDate: '20261203',
    description: 'Flagship multimodal MoE (2.74T total, 66B active) for long-horizon coding, tool use and reasoning. 1M context, image and video input, tunable thinking depth.',
    contextWindow: 1000000,
    maxCompletionTokens: 262144, // vendor ceiling; recommends 131072
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // Always thinks; omitting reasoning_effort defaults to 'max'.
    parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high', 'xhigh', 'max'] }],
    chatPrice: { input: 0.80, output: 3.10, cache: { read: 0.05 } },
    benchmark: { cbaElo: 1458 }, // lmarena: minimax-m4
  },

  // M3.1 Flash - efficient open-weight, natively multimodal, 1M context (2026-10-19). The retired 'MiniMax-M3.1-Flash-Preview' name is served as this model
  {
    id: 'MiniMax-M3.1-Flash',
    label: 'MiniMax M3.1 Flash',
    pubDate: '20261019',
    description: 'Efficient open-weight M-series model for agentic reasoning, tool use, coding and long-context tasks, natively multimodal (text, image, video input). 1M context, tunable thinking depth.',
    contextWindow: 1000000,
    maxCompletionTokens: 131072, // vendor-recommended; live ceiling is 524288 (512K)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // [MiniMax, 2026-10-23] probed: always thinks (reasoning_effort 'none' and thinking.type 'disabled' 400), reasoning_effort allows low..max, vendor default 'max'
    parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high', 'xhigh', 'max'] }],
    chatPrice: { input: 0.15, output: 0.60, cache: { read: 0.015 } }, // flat; no service_tier
  },

  // M3 - flagship, natively multimodal, 1M context (2026-06-01)
  {
    id: 'MiniMax-M3',
    label: 'MiniMax M3',
    pubDate: '20260601',
    description: 'Flagship: frontier coding and agentic reasoning, natively multimodal (text, image, video input). 1M context, 131K max output.',
    contextWindow: 1000000,
    maxCompletionTokens: 131072, // vendor-recommended; live ceiling is 524288 (512K)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // [MiniMax, 2026-08-24] no reasoning switch anymore: `reasoning_effort` is accepted-and-ignored (probed: 'none' still
    // emits a thinking block, an invalid value doesn't 400), so the none|high spec was inert and is gone. The documented
    // lever is `thinking: {type: 'disabled'|'adaptive'}` (probed, 0 reasoning tokens), which the 'openai' dialect won't send.
    // tiered PAYG pricing: boundary at 512K input tokens, >512K tier doubles. Priority tier (1.5x) not modeled.
    chatPrice: {
      input: [{ upTo: 512000, price: 0.30 }, { upTo: null, price: 0.60 }],
      output: [{ upTo: 512000, price: 1.20 }, { upTo: null, price: 2.40 }],
      cache: { read: [{ upTo: 512000, price: 0.06 }, { upTo: null, price: 0.12 }] },
    },
    benchmark: { cbaElo: 1432 }, // lmarena: minimax-m3
  },

  // M2.7 series - [MiniMax] closed to new users, retires 2026-11-18; gone from the docs model enum and price list. Kept hidden while
  // /v1/models still lists the M2.x ids: dropping them would resurface each as a '[?]' 0-day arrival.
  {
    id: 'MiniMax-M2.7',
    label: 'MiniMax M2.7',
    pubDate: '20260318',
    description: 'Recursive self-improvement and agentic capabilities. 200K context, 131K max output. ~60 t/s.',
    contextWindow: 204800,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.06 } },
    benchmark: { cbaElo: 1416 }, // lmarena: minimax-m2.7
    hidden: true, // retiring
  },
  {
    id: 'MiniMax-M2.7-highspeed',
    label: 'MiniMax M2.7 (Highspeed)',
    pubDate: '20260318',
    description: 'Faster M2.7 variant at ~100 t/s. 200K context, 131K max output.',
    contextWindow: 204800,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.60, output: 2.40, cache: { read: 0.06 } },
    benchmark: { cbaElo: 1416 }, // same weights as minimax-m2.7
    hidden: true, // retiring
  },

  // M2.5 series - same retirement as M2.7
  {
    id: 'MiniMax-M2.5',
    label: 'MiniMax M2.5',
    pubDate: '20260212',
    description: 'Strong coding and reasoning, best value. 200K context, 131K max output.',
    contextWindow: 204800,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.03 } },
    benchmark: { cbaElo: 1390 }, // lmarena: minimax-m2.5
    hidden: true, // retiring
  },
  {
    id: 'MiniMax-M2.5-highspeed',
    label: 'MiniMax M2.5 (Highspeed)',
    pubDate: '20260212',
    description: 'Faster M2.5 variant at ~100 t/s. 200K context, 131K max output.',
    contextWindow: 204800,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.60, output: 2.40, cache: { read: 0.03 } },
    benchmark: { cbaElo: 1390 }, // same weights as minimax-m2.5
    hidden: true, // retiring
  },

  // M2.1 series - off the docs, still listed, kept hidden (see M2.7)
  {
    id: 'MiniMax-M2.1',
    label: 'MiniMax M2.1',
    pubDate: '20251222',
    description: '230B params (10B active), multilingual coding. 200K context, 131K max output.',
    contextWindow: 204800,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.03 } },
    hidden: true, // yield to newer
  },
  {
    id: 'MiniMax-M2.1-highspeed',
    label: 'MiniMax M2.1 (Highspeed)',
    pubDate: '20251222',
    description: 'Faster M2.1 variant. 200K context, 131K max output.',
    contextWindow: 204800,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.60, output: 2.40, cache: { read: 0.03 } },
    hidden: true, // yield to newer
  },

  // M2 - off the docs, still listed, kept hidden (see M2.7)
  {
    id: 'MiniMax-M2',
    label: 'MiniMax M2',
    pubDate: '20251027',
    description: '230B params (10B active), agentic and reasoning. 200K context, 128K max output.',
    contextWindow: 204800,
    maxCompletionTokens: 128000,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.03 } },
    hidden: true, // yield to newer
  },

  // M1 - 1M context. [MiniMax, 2026-08-17] dropped from the docs model table and the price list, still served (probed).
  {
    id: 'MiniMax-M1',
    label: 'MiniMax M1',
    pubDate: '20250616',
    description: '456B total / 45.9B active MoE with lightning attention. 1M context, 40K max output.',
    contextWindow: 1000000,
    maxCompletionTokens: 40000,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.40, output: 2.20 },
    hidden: true, // yield to newer
  },

]);


// Served but never listed by /v1/models: a still-answering legacy id. Exempt from the stale-defs drift check.
const _minimaxUnlistedIds: string[] = ['MiniMax-M1'] satisfies LlmsMiniMaxModelId[];

/**
 * The curated table as-is, plus each listed id the table lacks as a visible '[?]' 0-day arrival with no context window (the
 * NVIDIA NIM convention): the app shows it at once, and the registry sync records and announces it without publishing it.
 * An empty list (the dispatch tolerates a failed or refused /v1/models) yields exactly the curated table.
 */
export function minimaxModelsToModelDescriptions(maybeModels: { id?: unknown }[], mainland: boolean): ModelDescriptionSchema[] {
  const apiIds = maybeModels.map(m => m.id).filter((id): id is string => typeof id === 'string');
  const knownIds = new Set<string>(_knownMiniMaxModels.map(m => m.id));

  // [DEV] drift: stale curated entries and unknown arrivals (skipped on an empty list, which is a failed fetch, not a delisting)
  if (Release.IsNodeDevBuild && apiIds.length)
    llmDevCheckModels_DEV('MiniMax', apiIds, [...knownIds], { ignoreStale: _minimaxUnlistedIds });

  const arrivals = apiIds
    .filter(id => !knownIds.has(id))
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
