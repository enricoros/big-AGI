import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { KnownModel, llmsDefineModels, llmsLabelUncurated, fromManualMapping } from '../../models.mappings';


/* <lineup>
 * Flagship     Command R+ (08-2024) -> Command A (03-2025) -> Command A Plus (05-2026), the last of the Command A family
 * Reasoning    Command A Reasoning (08-2025) -> Command A Plus
 * Vision       Command A Vision (07-2025) -> Command A Plus
 * Small        Command R (08-2024), Command R7B (12-2024), Command R7B Arabic (02-2025)
 * Translate    Command A Translate (08-2025); North Small Translate 1.0
 * Code         North Mini Code 1.0
 * Research     Aya Expanse 32B, Aya Vision 32B; Tiny Aya Global, Earth, Fire, Water
 * Gone         Command, Command Light, Command R 03-2024, Command R+ 04-2024 and their bare aliases (2025-09-15);
 *              Aya Expanse 8B and Aya Vision 8B (2026-04-04)
 *
 * Command A Plus     218B MoE, 25B active, open weights. Reads images. Thinks always: 'none' is a 422, and the native API
 *                    refuses thinking 'disabled'
 * North Mini Code    30B MoE, 3B active, open weights. No images. Thinks unless 'none'
 * Both               refuse a forced tool_choice (400), Command A Plus 'none' too; functions work on 'auto'
 * A Reasoning        thinks unless 'none', and takes a forced call. Served by vLLM, alone here: reasoning comes as
 *                    `reasoning`, not reasoning_content; prompt_tokens counts a hidden preamble that is not billed (1,400
 *                    tokens thinking, 500 not); max_tokens passes up to the context
 * No functions       Command A Vision (400), North Small Translate (400), Aya, Tiny Aya
 * </lineup> */

/* <upkeep>
 * sources    docs.cohere.com, raw: append .md to a page, llms.txt for the index. v2/docs/models.md for the status and the
 *            rounded context and output; v2/changelog.md; v2/docs/deprecations.md; v2/docs/rate-limits.md for the models
 *            that are contact-sales in production; v2/docs/compatibility-api.md for the parameters this endpoint takes.
 *            cohere.com/pricing renders its model tabs client-side: the rates are in the page's __next_f payload,
 *            under pricingGroup
 * keys       COHERE_API_KEY. Trial keys, and production keys on the newer models, get 1,000 calls a month
 * list       /compatibility/v1/models: ids only, chat and not. The native api.cohere.com/v1/models adds context_length,
 *            which the API enforces and the rows follow (the docs round it down: 128K for Command A Plus, 256K for
 *            Command A), `endpoints`, and `features` to diff with the interfaces. No dates: pubDate is the date printed on
 *            the model's changelog page, v2/changelog/<slug>; for Aya, the blog's
 * alive      1 token. An unknown id is a 404, a retired one a 404 with its removal date
 * probe      max_tokens over the ceiling 400s with the ceiling. reasoning_effort takes 'none' and 'high': the rest 422.
 *            Unknown fields pass silently. `features` overstates: Tiny Aya lists tools and never calls one. A reply cut
 *            while thinking repeats the reasoning as content (Command A Plus)
 * price      only what cohere.com/pricing prints per token. Command A Plus and North Mini Code are 'Free' cards (API key
 *            $0, model download $0) and contact-sales in production, North Small Translate is free tier only: no price.
 *            Elsewhere the site prints $2.50 and $10 for Command A Plus, on the old Command A card, and Cohere sells it
 *            on OpenRouter at $0.30 and $1.50: neither is the price of this API
 * usage      prompt_tokens is the billed input (not on A Reasoning). cached_tokens comes on a first request too, and up
 *            to the whole prompt on a repeat, undiscounted: the native billed_units stay, and no page has a cached rate
 * aliases    unlisted, and answering: north-mini-code, north-mini-code-1-0, north-small-translate-09-2026, and
 *            command-nightly, which answers as itself with Command A's ceiling. north-small-translate-1-0 is a 404
 * followers  names (prettyShortChatModelName in dMessageUtils.tsx); the 'cohere' dialect in openai.chatCompletions.ts,
 *            which sends reasoning_effort as is; the non-chat check of llm-listing.checker.ts
 * </upkeep> */


// --- Cohere Model ID inference (auto-derived from _knownCohereModels) ---
export type LlmsCohereModelId = typeof _knownCohereModels[number]['idPrefix'];


const _IF_Chat = [LLM_IF_OAI_Chat];
const _IF_Chat_Vision = [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision];
const _IF_Tools = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn];
const _IF_Tools_Reasoning = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning];
const _IF_Tools_Vision_Reasoning = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning];

const _PS_Reasoning: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
] as const;

// cached input bills at the input rate: without a read rate, the cached_tokens of nearly every reply would price at 0
const _price = (input: number, output: number) => ({ input, output, cache: { read: input } });

// 3.35B research minis
const _TinyAya = {
  pubDate: '20260217',
  contextWindow: 8192,
  interfaces: _IF_Chat,
  maxCompletionTokens: 8192,
  hidden: true,
} satisfies Partial<KnownModel>;


const _knownCohereModels = llmsDefineModels<KnownModel>()([

  {
    idPrefix: 'command-a-plus-05-2026',
    label: 'Command A Plus',
    pubDate: '20260520',
    description: 'Cohere flagship MoE (218B total, 25B active, Apache 2.0). Agentic reasoning with vision, tool use, and long-context RAG across 48 languages. 436K context, 64K output. Always thinks.',
    contextWindow: 436000,
    interfaces: _IF_Tools_Vision_Reasoning,
    maxCompletionTokens: 64000,
  },

  {
    idPrefix: 'command-a-reasoning-08-2025',
    label: 'Command A Reasoning',
    pubDate: '20250821',
    description: 'Reasoning-tuned Command A for multi-step agents and hard problem solving across 23 languages. 288K context, 32K output.',
    contextWindow: 288768,
    interfaces: _IF_Tools_Reasoning,
    maxCompletionTokens: 32768, // by the docs: the API no longer checks it
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 2.5, output: 10 }, // the last published: its card left cohere.com/pricing in 2026-08. No cached_tokens here
  },

  {
    idPrefix: 'command-a-03-2025',
    label: 'Command A',
    pubDate: '20250313',
    description: 'Cohere\'s efficient 111B enterprise model for agents, tool use, and multilingual RAG. Strong performance on 2 GPUs. 288K context.',
    contextWindow: 288000,
    interfaces: _IF_Tools,
    maxCompletionTokens: 8192,
    chatPrice: _price(2.5, 10), // the last published: its card left cohere.com/pricing in 2026-08
    benchmark: { cbaElo: 1354 },
  },

  {
    idPrefix: 'command-a-vision-07-2025',
    label: 'Command A Vision',
    pubDate: '20250731',
    description: 'Multimodal Command A for charts, graphs, diagrams, OCR, and document understanding across 6 languages. 128K context. No tool use.',
    contextWindow: 128000,
    interfaces: _IF_Chat_Vision,
    maxCompletionTokens: 8192,
  },

  {
    idPrefix: 'north-mini-code-1.0',
    label: 'North Mini Code',
    pubDate: '20260609',
    description: 'Compact agentic coding MoE (30B total, 3B active, Apache 2.0) from Cohere\'s North platform. Reasoning and tool use over very long context (436K).',
    contextWindow: 436000,
    interfaces: _IF_Tools_Reasoning,
    maxCompletionTokens: 64000,
    parameterSpecs: _PS_Reasoning,
  },

  {
    idPrefix: 'command-r-plus-08-2024',
    label: 'Command R+ (08-2024)',
    pubDate: '20240830',
    description: 'Prior-generation flagship for RAG, tool use, and multi-step agents. 128K context. Superseded by Command A.',
    contextWindow: 128000,
    interfaces: _IF_Tools,
    maxCompletionTokens: 4096,
    chatPrice: _price(2.5, 10),
    benchmark: { cbaElo: 1276 },
    isLegacy: true,
  },

  {
    idPrefix: 'command-r-08-2024',
    label: 'Command R (08-2024)',
    pubDate: '20240830',
    description: 'Cost-efficient model for RAG, tool use, and agents. 128K context. Superseded by Command A.',
    contextWindow: 128000,
    interfaces: _IF_Tools,
    maxCompletionTokens: 4096,
    chatPrice: _price(0.15, 0.6),
    benchmark: { cbaElo: 1251 },
    isLegacy: true,
  },

  {
    idPrefix: 'command-r7b-12-2024',
    label: 'Command R7B',
    pubDate: '20241213',
    description: 'Smallest, fastest R-series model. Efficient RAG, tool use, and on-device workloads. 132K context.',
    contextWindow: 132000,
    interfaces: _IF_Tools,
    maxCompletionTokens: 4096,
    chatPrice: _price(0.0375, 0.15),
  },

  {
    idPrefix: 'command-r7b-arabic-02-2025',
    label: 'Command R7B Arabic',
    pubDate: '20250227',
    description: 'Command R7B tuned for Modern Standard Arabic and English enterprise use cases. 128K context.',
    contextWindow: 128000,
    interfaces: _IF_Tools,
    maxCompletionTokens: 4096,
    chatPrice: _price(0.0375, 0.15),
    hidden: true,
  },

  {
    idPrefix: 'command-a-translate-08-2025',
    label: 'Command A Translate',
    pubDate: '20250828',
    description: 'Specialized machine translation across 23 languages, with tool use and JSON output. 8K context.',
    contextWindow: 8992,
    interfaces: _IF_Tools,
    maxCompletionTokens: 8000,
    hidden: true,
  },

  {
    idPrefix: 'north-small-translate-1.0',
    label: 'North Small Translate',
    pubDate: '20260910',
    description: 'Translation MoE (218B total, 25B active, CC BY-NC 4.0) from Cohere\'s North platform, covering 50+ languages and locales. 32K context, 16K output. Text only, no tool use.',
    contextWindow: 32768,
    interfaces: _IF_Chat,
    maxCompletionTokens: 16384,
    hidden: true,
  },

  {
    idPrefix: 'c4ai-aya-expanse-32b',
    label: 'Aya Expanse 32B',
    pubDate: '20241024',
    description: 'Open-weights multilingual research model covering 23 languages. 128K context. Text only.',
    contextWindow: 128000,
    interfaces: _IF_Chat,
    maxCompletionTokens: 4096,
    chatPrice: _price(0.5, 1.5),
    benchmark: { cbaElo: 1267 },
  },

  {
    idPrefix: 'c4ai-aya-vision-32b',
    label: 'Aya Vision 32B',
    pubDate: '20250304',
    description: 'Open-weights multilingual vision research model (23 languages) with image understanding. 16K context.',
    contextWindow: 16384,
    interfaces: _IF_Chat_Vision,
    maxCompletionTokens: 4096,
    chatPrice: _price(0.5, 1.5),
  },

  {
    ..._TinyAya,
    idPrefix: 'tiny-aya-global',
    label: 'Tiny Aya Global',
    description: 'Tiny multilingual research model (3.35B), best balance across 70 languages. 8K context. Text only.',
  },

  {
    ..._TinyAya,
    idPrefix: 'tiny-aya-earth',
    label: 'Tiny Aya Earth',
    description: 'Tiny Aya (3.35B) region-specialized for West Asian and African languages. 8K context. Text only.',
  },

  {
    ..._TinyAya,
    idPrefix: 'tiny-aya-fire',
    label: 'Tiny Aya Fire',
    description: 'Tiny Aya (3.35B) region-specialized for South Asian languages. 8K context. Text only.',
  },

  {
    ..._TinyAya,
    idPrefix: 'tiny-aya-water',
    label: 'Tiny Aya Water',
    description: 'Tiny Aya (3.35B) region-specialized for European and Asia-Pacific languages. 8K context. Text only.',
  },

]);


// the list mixes in the endpoints that are not chat: embeddings, rerankers, transcription, document parsing
const _cohereNonChatPrefixes: string[] = ['embed-', 'rerank-', 'cohere-transcribe', 'parse-'];

export function cohereModelFilter(cohereModelId: string): boolean {
  return !_cohereNonChatPrefixes.some(prefix => cohereModelId.startsWith(prefix));
}

export function cohereModelToModelDescription(cohereModelId: string): ModelDescriptionSchema {
  return fromManualMapping(_knownCohereModels, cohereModelId, undefined, undefined, {
    idPrefix: cohereModelId,
    label: llmsLabelUncurated(cohereModelId.replaceAll(/[_-]/g, ' ')),
    description: 'New Cohere arrival, not yet curated - capabilities and context window unverified.',
    contextWindow: null,
    interfaces: [LLM_IF_OAI_Chat],
    hidden: true,
  });
}

/** In the order of the rows above, then the unknown ids */
export function cohereModelSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema) {
  const aIndex = _knownCohereModels.findIndex(m => a.id.startsWith(m.idPrefix));
  const bIndex = _knownCohereModels.findIndex(m => b.id.startsWith(m.idPrefix));
  if (aIndex !== -1 && bIndex !== -1)
    return aIndex - bIndex;
  if (aIndex !== -1) return -1;
  if (bIndex !== -1) return 1;
  return a.id.localeCompare(b.id);
}
