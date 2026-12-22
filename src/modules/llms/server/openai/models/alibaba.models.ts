import { LLM_IF_NoTemperature, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { fromManualMapping, llmsDefineManualMappings, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * Max          Qwen Max -> 3.7 Max -> 3.8 Max, 3.8 Max 0902, Qwen4 Max
 * Plus         Qwen Plus -> 3.5 Plus -> 3.6 Plus -> 3.7 Plus
 * Flash        Qwen Flash, 3.5 Flash -> 3.6 Flash -> 3.7 Flash, 3.8 Flash
 * Open         3.5 397B-A17B, 122B-A10B, 35B-A3B, 27B; 3.6 35B-A3B, 27B; 3.8 2.4T-A95B, 27B; Qwen4 35B-A3B
 * Vision       Qwen3 VL Plus -> 3.7 Plus: Plus, Max and Flash read images and video
 * Coder        Qwen3 Coder Flash -> 3.7 Plus
 * DeepSeek     V4 Pro -> V4 Pro 0813; V4 Flash 0731 -> V4.1 Flash, V4.1 Flash 1017 -> V4.1 Flash 1214      resold
 * GLM          5.1 -> 5.2, 5.3, 5.4                                                                        resold
 * GLM fast     5.2 Fast (preview), 5.3 Prime: the same model, 1.5-2x the output speed, 2x the price        resold
 * Kimi         K2.7 Code, K3, K3.1 Pro                                                                     resold
 * Kimi fast    K3.1 Pro Prime: the same model, 2-3x the output speed, 2x the price                         resold
 * Not chat     image, video, Omni, speech, translation, OCR, captions, roleplay, embeddings, decisions: _alibabaModelFilter
 * Going        2027-01-19: 3.5 Plus, 3.5 397B-A17B. 2027-03-01: Qwen Max, Plus and Flash, the rest of 3.5, Qwen3 VL Plus and
 *              Coder Flash
 * Gone         QwQ
 *
 * Qwen4        thinking turns off on both; 'high' is the default and below 'max', so it is offered
 * Qwen3.8      the first Qwen with an effort ladder. 2.4T-A95B cannot turn thinking off
 * Qwen3.7      takes reasoning_effort below 'max' and honors only none and minimal, as off: a toggle, as on older Qwen
 * GLM          5.3 and 5.4 think always; 5.2 and its Fast tier have a ladder of their own
 * Tiers        a tiered price steps input and output up by the request's input tokens
 * </lineup> */

/* <upkeep>
 * sources    alibabacloud.com/help/en/model-studio/: models, model-pricing (International = Singapore, USD; 'Original' is
 *            the list price), context-cache, newly-released-models (changelog by region), model-depreciation (shutdown dates),
 *            text-generation-model (featured and legacy: who succeeds whom), and a page per model (qwen3-8-max for
 *            qwen3.8-max), the only one with the caps and the cache-hit price. They lag launches by weeks, and a model page
 *            can skip a region that the price table prices. curl -L -A "Mozilla/5.0" gets the tables in the HTML. Tiebreaker
 *            for Qwen: openrouter.ai/api/v1/models/qwen/<id>/endpoints: its Alibaba endpoint has the International tiers,
 *            cache read, caps and modalities, and is often the only price of a new model; it may show a promotion, where this
 *            file keeps the list price. Its price of a resold model is not Alibaba's (1.15x on K3.1 Pro and GLM-5.4)
 * keys       ALIBABA_API_KEY
 * list       dashscope-intl.aliyuncs.com/compatible-mode/v1/models: id, created and owned_by only, so every price, cap and
 *            window here is editorial. It lists ids that 400 'The product is not activated' on our key (ZHIPU/GLM-5.3,
 *            kimi/kimi-k3, mindlab/macaron-v1.1-venti-pro): left uncurated. It lacks ids that answer (_ALIBABA_UNLISTED_IDS):
 *            probe each id of the price table that it lacks
 * alive      a per-model free quota, once spent, masks probes. 403 AllocationQuota.FreeTierOnly: the id answers only on the
 *            free quota of our key (deepseek-v4-pro). 403 'Access denied': the id exists and is closed to our key
 *            (qwen3.8-max-prime, qwen4-max-prime, retired previews)
 * probe      max_tokens 999999 prints 'Range of max_tokens should be [1, N]', N by enable_thinking; an oversized prompt prints
 *            'Range of input length'. N is what the API accepts, not the cap: the model page and OpenRouter win when they agree.
 *            reasoning_effort is validated per model, and accepted is not honored: tell tiers apart by the prompt tokens of
 *            the hidden preamble, and by reasoning_tokens where it has none (GLM) or splits fewer tiers than are served
 *            (Kimi). The API reference's effort tables are not measurements: it gives qwen3.6-flash the ladder of Qwen3.8,
 *            and the model serves a toggle
 * window     the model page's 1M, not the input that the API takes: 991,808 on Qwen3.8, 983,616 with thinking (27B, Flash);
 *            983,616 on 3.7 Flash and Qwen4 Max
 * cache      implicit hit 20% of input, explicit write 125% and hit 10% (context-cache), except where the model page or the
 *            price table says otherwise: DeepSeek, Macaron, Qwen3.8, Qwen4, Kimi K3 and K3.1 Pro
 * remove     a retired line goes in _ALIBABA_DENY_LIST and is never listed
 * followers  hosts that cite these rows (`= alibaba.models.ts '<id>'`: Together, Fireworks, Cerebras, Modular); the 'alibaba'
 *            dialect in openai.chatCompletions.ts; names (openFamilyRegex in dMessageUtils.tsx); tokens.approximate.ts.
 *            No OpenRouter lookup, no Auto pick
 * </upkeep> */


// --- Alibaba Model ID inference (auto-derived from _knownAlibabaChatModels) ---
export type LlmsAlibabaModelId = typeof _knownAlibabaChatModels[number]['idPrefix'];


// Interfaces
const IF_TEXT = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning];
const IF_VISION = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning];


// Thinking, as llmVndMiscEffort: the 'alibaba' dialect sends enable_thinking, and reasoning_effort only for 'low' and 'max'
// (openai.chatCompletions.ts), so 'high' is the default. Where the default is the top tier, 'high' is left out

// Off ('none'), On ('high'), or unset for the vendor default, usually on
const _PS_Thinking: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
] as const;

// DeepSeek V4: low < high < max, the tiers of DeepSeek's own API (measured in openai.chatCompletions.ts). V4.1 Flash, 1017 and
// undated, takes 'ultra' too, and its prompt tokens show no tier
const _PS_DeepSeekEffort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
] as const;

// GLM-5.2, by reasoning_tokens (n=15 per value): off {none, minimal} | ~550-660 {low, medium, high} | ~1.0-1.1K {xhigh, max,
// default}, Z.ai's own mapping. Its Fast tier has the same buckets (n=3)
const _PS_GlmEffort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'max'] },
] as const;

// Qwen3.8 Max and 27B, by the prompt tokens of the hidden preamble: off {none} | {medium} | reduced {low, minimal} | top {high,
// xhigh, max, default}. 'medium' cannot be sent
const _PS_Qwen38Effort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'max'] },
] as const;

// Low / Max without Off, for the ids that 400 on enable_thinking:false ('restricted to True'). GLM-5.4, by reasoning_tokens
// (n=6 per value): ~320 {low} | ~490 {high} | ~780 {max, default}; it takes no other value, and 'high' cannot be sent
const _PS_Qwen38EffortAlwaysOn: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['low', 'max'] },
] as const;

const _PS_Qwen4Effort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
] as const;

// Kimi K3 and K3.1 Pro, Prime included, by reasoning_tokens (n=5-6 per value): off {none} | ~270 {low} | ~500-800 {medium,
// high} | ~800-1000 {xhigh, max, default}. 'minimal' is low on K3.1 Pro and erratic on K3. The preamble's prompt tokens split
// only the top tier from the rest, and the middle tier cannot be sent
const _PS_KimiEffort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'max'] },
] as const;


// `benchmark` is LMArena text: the board's row of the same model, at its highest effort where there are several, unless the
// row names another
const _knownAlibabaChatModels = llmsDefineManualMappings([

  // --- Qwen ---
  {
    idPrefix: 'qwen4-max',
    label: 'Qwen4 Max',
    parameterSpecs: _PS_Qwen4Effort, // the API takes all 8 values; the model serves low < high (default) < xhigh = max
    pubDate: '20261116', // on OpenRouter; on the API list from 2026-11-18
    description: 'Next-generation Qwen flagship: multimodal (text, image, video input) with deep reasoning, for coding, frontend design and complex agentic tasks. 1M context.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072, // the model page allows 262,144 with thinking on
    chatPrice: { input: 1.50, output: 4.50, cache: { read: 0.075 } }, // cache write: 1.875 for 5m, 3.00 for 1h
  },
  {
    idPrefix: 'qwen4-35b-a3b',
    label: 'Qwen4 35B-A3B',
    parameterSpecs: _PS_Qwen4Effort,
    pubDate: '20261204',
    description: 'Open-weights Qwen4 multimodal model: 35B sparse MoE with 3B active parameters. 1M context, adjustable thinking, and image/video understanding.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072, // the model page allows 256K with thinking on
    chatPrice: { input: 0.06, output: 0.36, cache: { read: 0.003 } },
  },
  {
    idPrefix: 'qwen3.8-max',
    label: 'Qwen3.8 Max',
    parameterSpecs: _PS_Qwen38Effort,
    pubDate: '20260719', // qwen3.8-max-preview on the Token Plan; this id from 2026-08-03
    description: 'Flagship 2.4T-parameter sparse MoE multimodal model with 1M context, thinking, and vision/video understanding.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072, // 64K with thinking off
    chatPrice: { input: 2.00, output: 6.00, cache: { read: 0.25 } },
    benchmark: { cbaElo: 1484 },
  },
  {
    // qwen3.8-max-2026-09-02 answers as this id, unlisted. Shown, as qwen3.8-max has not moved onto it (they answer
    // differently), though OpenRouter folded qwen3.8-max into its 0902 slug
    idPrefix: 'qwen3.8-max-0902',
    label: 'Qwen3.8 Max 0902',
    parameterSpecs: _PS_Qwen38Effort,
    pubDate: '20260902',
    description: 'Upgraded 0902 snapshot of Qwen3.8 Max: stronger engineering-scale coding, agent tool orchestration, and visual understanding. 1M context, thinking, vision/video.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072, // with thinking off too
    chatPrice: { input: 2.00, output: 6.00, cache: { read: 0.25 } },
  },
  {
    idPrefix: 'qwen3.8-2.4t-a95b',
    label: 'Qwen3.8 2.4T-A95B',
    parameterSpecs: _PS_Qwen38EffortAlwaysOn,
    pubDate: '20260812',
    description: 'Open-weights release of the Qwen3.8 flagship: 2.4T sparse MoE, ~95B active. Text-only serving with 1M context and always-on thinking.',
    contextWindow: 1000000,
    interfaces: IF_TEXT,
    maxCompletionTokens: 131072,
    chatPrice: { input: 2.00, output: 6.00, cache: { read: 0.25 } },
  },
  {
    idPrefix: 'qwen3.8-27b',
    label: 'Qwen3.8 27B',
    parameterSpecs: _PS_Qwen38Effort,
    pubDate: '20260814', // the open weights; DashScope served it from after 2026-08-17
    description: 'Open-weights 27B dense vision-language model of the Qwen3.8 line. 1M context, thinking, image/video input.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072,
    chatPrice: { input: 0.50, output: 3.00, cache: { read: 0.10 } },
    benchmark: { cbaElo: 1436 },
  },
  {
    idPrefix: 'qwen3.8-flash',
    label: 'Qwen3.8 Flash',
    parameterSpecs: _PS_Qwen38Effort,
    pubDate: '20260826',
    description: 'Latest fast multimodal model of the Qwen3.8 line: 1M context, thinking (on by default), vision/video, 128K output.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072,
    chatPrice: { input: 0.15, output: 0.47, cache: { read: 0.016 } },
  },
  {
    idPrefix: 'qwen3.7-max',
    label: 'Qwen3.7 Max',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260622',
    description: 'Flagship agent model with native extended thinking and 1M context. Text-only; strong at coding, productivity, and long-horizon autonomous tasks.',
    contextWindow: 1000000,
    interfaces: IF_TEXT,
    maxCompletionTokens: 131072,
    chatPrice: { input: 2.50, output: 7.50, cache: { read: 0.50 } },
    benchmark: { cbaElo: 1474 }, // the board's qwen3.7-max-preview, the same model
    hidden: true, // superseded by qwen3.8-max and qwen4-max, both cheaper
  },
  {
    idPrefix: 'qwen3.7-plus',
    label: 'Qwen3.7 Plus',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260601',
    description: 'Multimodal agent model with 1M context, native thinking, and vision/video understanding. Lower cost than Max.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072,
    chatPrice: {
      input: [{ upTo: 256000, price: 0.40 }, { upTo: null, price: 1.20 }],
      output: [{ upTo: 256000, price: 1.60 }, { upTo: null, price: 4.80 }],
    }, // implicit cache: 0.08 (<=256K) / 0.24 (>256K)
    benchmark: { cbaElo: 1455 },
  },
  {
    idPrefix: 'qwen3.7-flash',
    label: 'Qwen3.7 Flash',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260715', // from its snapshot id, qwen3.7-flash-2026-07-15; on the API from 2026-07-24
    description: 'Latest fast multimodal model with 1M context, thinking (on by default), vision, and 128K output.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072, // the model page; OpenRouter says 64K
    chatPrice: {
      input: [{ upTo: 32000, price: 0.03 }, { upTo: 256000, price: 0.10 }, { upTo: null, price: 0.20 }],
      output: [{ upTo: 32000, price: 0.13 }, { upTo: 256000, price: 0.40 }, { upTo: null, price: 0.80 }],
    }, // implicit cache: 0.006 / 0.02 / 0.04
  },
  {
    idPrefix: 'qwen3.6-flash',
    label: 'Qwen3.6 Flash',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260622',
    description: 'Fast, cost-effective multimodal model with 1M context, near-flagship quality, vision/video, and built-in tools.',
    contextWindow: 1000000,
    interfaces: IF_VISION,
    maxCompletionTokens: 65536,
    chatPrice: {
      input: [{ upTo: 256000, price: 0.25 }, { upTo: null, price: 1.00 }],
      output: [{ upTo: 256000, price: 1.50 }, { upTo: null, price: 4.00 }],
    },
    hidden: true, // superseded by qwen3.7-flash and qwen3.8-flash, both cheaper
  },
  {
    idPrefix: 'qwen3-vl-plus',
    label: 'Qwen3 VL Plus',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260430',
    description: 'Vision-language model with strong visual reasoning and thinking, superseded by the multimodal Plus, Max and Flash models. Tiered pricing by input length (up to 256K).',
    contextWindow: 262144,
    interfaces: IF_VISION,
    maxCompletionTokens: 32768,
    chatPrice: {
      input: [{ upTo: 32000, price: 0.20 }, { upTo: 128000, price: 0.30 }, { upTo: null, price: 0.60 }],
      output: [{ upTo: 32000, price: 1.60 }, { upTo: 128000, price: 2.40 }, { upTo: null, price: 4.80 }],
    },
    hidden: true, // superseded by qwen3.7-plus, which reads images at a 1M window
  },

  // --- Superseded Qwen, all hidden: windows and output caps from OpenRouter's Alibaba endpoints ---
  {
    idPrefix: 'qwen3.6-plus', label: 'Qwen3.6 Plus', pubDate: '20260402', hidden: true,
    description: 'Previous Plus tier, superseded by Qwen3.7 Plus. 1M context, thinking, vision.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 1000000, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: [{ upTo: 256000, price: 0.50 }, { upTo: null, price: 2.00 }], output: [{ upTo: 256000, price: 3.00 }, { upTo: null, price: 6.00 }] },
  },
  {
    idPrefix: 'qwen3.6-35b-a3b', label: 'Qwen3.6 35B-A3B', pubDate: '20260427', hidden: true,
    description: 'Open 35B-A3B MoE multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: 0.375, output: 2.25 },
  },
  {
    idPrefix: 'qwen3.6-27b', label: 'Qwen3.6 27B', pubDate: '20260427', hidden: true,
    description: 'Open 27B dense multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: 0.60, output: 3.60 },
  },
  {
    idPrefix: 'qwen3.5-plus', label: 'Qwen3.5 Plus', pubDate: '20260215', hidden: true,
    description: 'Former Plus tier, superseded by Qwen3.6/3.7 Plus. 1M context, thinking, vision.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 1000000, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: [{ upTo: 256000, price: 0.40 }, { upTo: null, price: 0.50 }], output: [{ upTo: 256000, price: 2.40 }, { upTo: null, price: 3.00 }] },
  },
  {
    idPrefix: 'qwen3.5-flash', label: 'Qwen3.5 Flash', pubDate: '20260223', hidden: true,
    description: 'Former Flash tier, superseded by Qwen3.6/3.7 Flash. 1M context, thinking, vision.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 1000000, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: 0.10, output: 0.40, cache: { read: 0.02 } },
  },
  {
    idPrefix: 'qwen3.5-397b-a17b', label: 'Qwen3.5 397B-A17B', pubDate: '20260216', hidden: true,
    description: 'Open 397B-A17B MoE multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: 0.60, output: 3.60 },
  },
  {
    idPrefix: 'qwen3.5-122b-a10b', label: 'Qwen3.5 122B-A10B', pubDate: '20260225', hidden: true,
    description: 'Open 122B-A10B MoE multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: 0.40, output: 3.20 },
  },
  {
    idPrefix: 'qwen3.5-35b-a3b', label: 'Qwen3.5 35B-A3B', pubDate: '20260225', hidden: true,
    description: 'Open 35B-A3B MoE multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: 0.25, output: 2.00 },
  },
  {
    idPrefix: 'qwen3.5-27b', label: 'Qwen3.5 27B', pubDate: '20260225', hidden: true,
    description: 'Open 27B dense multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: IF_VISION,
    chatPrice: { input: 0.30, output: 2.40 },
  },
  {
    idPrefix: 'qwen3-coder-flash', label: 'Qwen3 Coder Flash', pubDate: '20250728', hidden: true,
    description: 'Former budget coder, superseded by Qwen3.7 Plus. 1M context, non-thinking.',
    contextWindow: 1000000, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn],
    chatPrice: { input: [{ upTo: 32000, price: 0.30 }, { upTo: 128000, price: 0.50 }, { upTo: 256000, price: 0.80 }, { upTo: null, price: 1.60 }], output: [{ upTo: 32000, price: 1.50 }, { upTo: 128000, price: 2.50 }, { upTo: 256000, price: 4.00 }, { upTo: null, price: 9.60 }] },
  },

  // --- Legacy aliases, which Alibaba points at its latest snapshot: off its recommended list, all hidden ---
  {
    idPrefix: 'qwen-max',
    label: 'Qwen Max',
    description: 'Best quality of the stable commercial line. 32K context.',
    contextWindow: 32768,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn],
    maxCompletionTokens: 8192,
    chatPrice: { input: 1.60, output: 6.40 },
    hidden: true, // superseded by qwen3.7-max
  },
  {
    idPrefix: 'qwen-plus',
    label: 'Qwen Plus',
    parameterSpecs: _PS_Thinking,
    description: 'Balanced quality, speed, and cost with hybrid thinking. 1M context.',
    contextWindow: 1000000,
    interfaces: IF_TEXT,
    maxCompletionTokens: 32768,
    chatPrice: {
      input: [{ upTo: 256000, price: 0.40 }, { upTo: null, price: 1.20 }],
      output: [{ upTo: 256000, price: 1.20 }, { upTo: null, price: 3.60 }],
    },
    hidden: true, // superseded by qwen3.x, though Alibaba still maintains it
  },
  {
    idPrefix: 'qwen-flash',
    label: 'Qwen Flash',
    parameterSpecs: _PS_Thinking,
    description: 'Fast and very low cost with hybrid thinking. 1M context.',
    contextWindow: 1000000,
    interfaces: IF_TEXT,
    maxCompletionTokens: 32768,
    chatPrice: {
      input: [{ upTo: 256000, price: 0.05 }, { upTo: null, price: 0.25 }],
      output: [{ upTo: 256000, price: 0.40 }, { upTo: null, price: 2.00 }],
    },
    hidden: true, // superseded by qwen3.6-flash
  },

  // --- Resold: other vendors' models at Alibaba's prices, labeled (Alibaba) ---
  // Output 131072 is our cap where the vendor allows more: 393,216 on the DeepSeek pages, the whole window on Kimi.
  // DeepSeek: a decimal 1M window, not DeepSeek's own 1,048,576. DeepSeek's own API has undated ids only, and swaps checkpoints
  // behind them; here the dated snapshots are listed beside the undated ids, each with its own free quota, and Alibaba does not
  // say which checkpoint an undated id serves, as it does for Qwen: the snapshots are the visible rows. Prices are peak and
  // off-peak (half), at DeepSeek's own card and hours; chatPrice is the peak card, as in deepseek.models.ts, so off-peak costs
  // show 2x. The undated deepseek-v4-pro has a flat rate, above its 0813 snapshot
  {
    idPrefix: 'deepseek-v4.1-flash-1214',
    label: 'DeepSeek V4.1 Flash 1214 (Alibaba)',
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20261214',
    description: 'DeepSeek V4.1 Flash 1214 snapshot served via Alibaba Model Studio. Parallel tool calls for faster agentic tasks and stronger computer use. Multimodal 552B MoE with 1M context, native image input, and thinking on by default.',
    contextWindow: 1_000_000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072,
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } },
    benchmark: { cbaElo: 1474 }, // the board's deepseek-v4.1-flash-20260910-max, no longer on it; 1214 has no row
  },
  {
    idPrefix: 'deepseek-v4.1-flash-1017',
    label: 'DeepSeek V4.1 Flash 1017 (Alibaba)',
    hidden: true, // superseded by deepseek-v4.1-flash-1214
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20261017',
    description: 'DeepSeek V4.1 Flash 1017 snapshot served via Alibaba Model Studio. Stronger agentic coding with shorter outputs. Multimodal 552B MoE with 1M context, native image input, and thinking on by default.',
    contextWindow: 1_000_000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072, // max_tokens is not range-checked
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } },
    benchmark: { cbaElo: 1474 }, // the board's deepseek-v4.1-flash-20260910-max, no longer on it; 1017 has no row
  },
  {
    idPrefix: 'deepseek-v4.1-flash',
    label: 'DeepSeek V4.1 Flash (Alibaba)',
    hidden: true, // superseded by deepseek-v4.1-flash-1214
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20260910',
    description: 'DeepSeek V4.1 Flash served via Alibaba Model Studio. Multimodal 552B MoE with 1M context, native image input, and thinking on by default.',
    contextWindow: 1_000_000,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072,
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } },
    benchmark: { cbaElo: 1474 }, // the board's deepseek-v4.1-flash-20260910-max, no longer on it
  },
  {
    idPrefix: 'deepseek-v4-pro',
    label: 'DeepSeek V4 Pro (Alibaba)',
    hidden: true, // superseded by deepseek-v4-pro-0813
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20260424', // = deepseek.models.ts 'deepseek-v4-pro'
    description: 'DeepSeek V4 Pro served via Alibaba Model Studio (Alibaba pricing, well above DeepSeek-direct). 1M context, thinking.',
    contextWindow: 1_000_000,
    interfaces: IF_TEXT,
    maxCompletionTokens: 131072,
    chatPrice: { input: 2.40, output: 4.80, cache: { read: 0.20 } },
    benchmark: { cbaElo: 1458 },
  },
  {
    idPrefix: 'deepseek-v4-pro-0813',
    label: 'DeepSeek V4 Pro 0813 (Alibaba)',
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20260813',
    description: 'DeepSeek V4 Pro GA (0813) served via Alibaba Model Studio. Much stronger agentic and tool use than the April preview. 1M context, thinking.',
    contextWindow: 1_000_000,
    interfaces: IF_TEXT,
    maxCompletionTokens: 131072,
    chatPrice: { input: 1.32, output: 3.96, cache: { read: 0.132 } },
    benchmark: { cbaElo: 1464 }, // the board's deepseek-v4-pro-high-20260813
  },
  {
    idPrefix: 'deepseek-v4-flash-0731',
    label: 'DeepSeek V4 Flash 0731 (Alibaba)',
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20260731',
    description: 'DeepSeek V4 Flash 0731 revision served via Alibaba Model Studio. 1M context, thinking.',
    contextWindow: 1_000_000,
    interfaces: IF_TEXT, // and no structured outputs, per its page
    maxCompletionTokens: 131072,
    chatPrice: { input: 0.44, output: 1.32, cache: { read: 0.044 } },
    benchmark: { cbaElo: 1436 }, // the board's deepseek-v4-flash
    hidden: true, // superseded by deepseek-v4.1-flash
  },
  {
    idPrefix: 'glm-5.4',
    label: 'GLM-5.4 (Alibaba)',
    parameterSpecs: _PS_Qwen38EffortAlwaysOn,
    pubDate: '20261123', // = zai.models.ts 'glm-5.4'
    description: 'Z.ai GLM-5.4 served via Alibaba Model Studio. Loop Transformer flagship for coding and multi-step reasoning, with image and video input and always-on thinking. 1M context.',
    contextWindow: 1048576,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072,
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.28 } },
  },
  {
    idPrefix: 'glm-5.3',
    label: 'GLM-5.3 (Alibaba)',
    parameterSpecs: _PS_Qwen38EffortAlwaysOn, // reasoning_effort: low, high and max only
    pubDate: '20260814', // = zai.models.ts 'glm-5.3'
    description: 'Zhipu GLM-5.3 served via Alibaba Model Studio. 1M context, always-on thinking.',
    contextWindow: 1048576,
    interfaces: IF_TEXT, // image parts are dropped
    maxCompletionTokens: 131072,
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.28 } },
    benchmark: { cbaElo: 1481 },
  },
  {
    idPrefix: 'glm-5.3-prime',
    label: 'GLM-5.3 Prime (Alibaba)',
    parameterSpecs: _PS_Qwen38EffortAlwaysOn, // reasoning_effort: low, high and max only
    pubDate: '20260921', // from OpenRouter's slug z-ai/glm-5.3-prime-20260921
    description: 'Zhipu GLM-5.3 on Alibaba\'s fast-serving tier (Prime): same model, 1.5-2x output speed, 2x price. 1M context, always-on thinking.',
    contextWindow: 1048576, // OpenRouter rounds it to 1,000,000
    interfaces: IF_TEXT,
    maxCompletionTokens: 131072,
    chatPrice: { input: 2.80, output: 8.80, cache: { read: 0.56 } }, // no model page: the cache hit is the context-cache 20%
  },
  {
    idPrefix: 'glm-5.2',
    label: 'GLM-5.2 (Alibaba)',
    parameterSpecs: _PS_GlmEffort,
    pubDate: '20260616', // = zai.models.ts 'glm-5.2'
    description: 'Zhipu GLM-5.2 served via Alibaba Model Studio. 1M context, thinking.',
    contextWindow: 1048576,
    interfaces: IF_TEXT,
    maxCompletionTokens: 131072,
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.28 } }, // the Singapore cache hit; the Global regions print 25% of the old 1.10
    benchmark: { cbaElo: 1475 },
  },
  {
    idPrefix: 'glm-5.2-fast',
    label: 'GLM-5.2 Fast (Alibaba)',
    parameterSpecs: _PS_GlmEffort,
    pubDate: '20260710',
    description: 'Zhipu GLM-5.2 fast-serving tier via Alibaba Model Studio (preview). Same model, lower latency, ~2x price.',
    contextWindow: 1048576,
    interfaces: IF_TEXT,
    maxCompletionTokens: 131072,
    chatPrice: { input: 2.80, output: 8.80, cache: { read: 0.56 } },
    hidden: true, // the API serves glm-5.2-fast-preview only: show it at GA
  },
  {
    idPrefix: 'glm-5.1', label: 'GLM-5.1 (Alibaba)', pubDate: '20260407', hidden: true,
    description: 'Zhipu GLM-5.1 served via Alibaba Model Studio, superseded by GLM-5.2. 200K context, thinking.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 202745, maxCompletionTokens: 131072, // input: 169,984 with thinking on
    interfaces: IF_TEXT,
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.28 } },
  },
  {
    idPrefix: 'kimi-k3.1-pro', // its own row, or it would take kimi-k3's price by prefix
    label: 'Kimi K3.1 Pro (Alibaba)',
    parameterSpecs: _PS_KimiEffort,
    pubDate: '20261023', // = moonshot.models.ts 'kimi-k3.1-pro'
    description: 'Moonshot Kimi K3.1 Pro served via Alibaba Model Studio. K3 with scaled-up post-training: stronger coding and long-horizon agentic work. Multimodal, thinking on by default, 1M context.',
    contextWindow: 1048576,
    interfaces: [...IF_VISION, LLM_IF_NoTemperature], // temperature: the same 400 as kimi-k3
    maxCompletionTokens: 131072,
    chatPrice: { input: 2.00, output: 10.00, cache: { read: 0.20 } },
    benchmark: { cbaElo: 1484 },
  },
  {
    idPrefix: 'kimi-k3.1-pro-prime',
    label: 'Kimi K3.1 Pro Prime (Alibaba)',
    parameterSpecs: _PS_KimiEffort,
    pubDate: '20261023', // = moonshot.models.ts 'kimi-k3.1-pro'
    description: 'Moonshot Kimi K3.1 Pro on Alibaba\'s fast-serving tier (Prime): same model, 2-3x the output speed, 2x the price. Multimodal, thinking on by default, 1M context.',
    contextWindow: 1048576,
    interfaces: [...IF_VISION, LLM_IF_NoTemperature], // temperature: the same 400 as kimi-k3
    maxCompletionTokens: 131072,
    chatPrice: { input: 4.00, output: 20.00, cache: { read: 0.20 } }, // the cache hit is as listed, not doubled
    benchmark: { cbaElo: 1484 - 1 }, // no row on the board: the weights of kimi-k3.1-pro
  },
  {
    idPrefix: 'kimi-k3',
    label: 'Kimi K3 (Alibaba)',
    parameterSpecs: _PS_KimiEffort,
    pubDate: '20260716', // = moonshot.models.ts 'kimi-k3'
    description: 'Moonshot Kimi K3 flagship served via Alibaba Model Studio. Multimodal, thinking on by default, 1M context.',
    contextWindow: 1048576,
    interfaces: [...IF_VISION, LLM_IF_NoTemperature], // temperature other than 0, 0.6 or 1 400s
    maxCompletionTokens: 131072,
    chatPrice: { input: 3.00, output: 15.00, cache: { read: 0.30 } },
    benchmark: { cbaElo: 1488 },
  },
  {
    idPrefix: 'kimi-k2.7-code',
    label: 'Kimi K2.7 Code (Alibaba)',
    pubDate: '20260612', // = moonshot.models.ts 'kimi-k2.7-code'
    description: 'Moonshot Kimi K2.7 Code served via Alibaba Model Studio. Multimodal, always-on thinking, 256K context.',
    contextWindow: 262144,
    interfaces: IF_VISION,
    maxCompletionTokens: 131072,
    chatPrice: { input: 0.95, output: 4.00, cache: { read: 0.19 } },
  },

]);


// dated snapshots (-YYYY-MM-DD, -2507) and -preview/-latest aliases: hidden unless curated verbatim
const _ALIBABA_DATED_SNAPSHOT = /(?:-\d{4}-\d{2}-\d{2}|-\d{4})$/;
const _ALIBABA_PREVIEW_ALIAS = /-(?:preview|latest)$/;

// never listed: matched by exact id or 'id-' prefix
const _ALIBABA_DENY_LIST = [
  'qwq-plus',                       // QwQ reasoning-era line (qwq-plus-2025-03-05 still listed)
];

// served and on the price table, yet absent from the list (GET /models/<id> 404s too): added to every listing. Both are on
// the default host (Singapore); Prime is not priced in the Global regions
const _ALIBABA_UNLISTED_IDS: LlmsAlibabaModelId[] = [
  'kimi-k3.1-pro',
  'kimi-k3.1-pro-prime',
];


/** The listing of a key: the chat models of its list, plus the ids that the list omits */
export function alibabaModelsToModelDescriptions(wireModels: { id: string, created?: number }[]): ModelDescriptionSchema[] {
  const unlisted = _ALIBABA_UNLISTED_IDS
    .filter(id => !wireModels.some(m => m.id === id))
    .map((id): { id: string, created?: number } => ({ id }));
  return [...wireModels, ...unlisted]
    .filter(({ id }) => _alibabaModelFilter(id))
    .map(({ id, created }) => _alibabaModelToModelDescription(id, created))
    .sort(_alibabaModelSort);
}

function _alibabaModelFilter(modelId: string): boolean {
  if (_ALIBABA_DENY_LIST.some(deny => modelId === deny || modelId.startsWith(deny + '-')))
    return false;
  // Keep only chat/text-generation models; exclude image/audio/video/translation/embedding/agent services.
  const excludePatterns = [
    'text-embedding', // embeddings
    'image',          // image gen/edit: qwen-image*, wan2.7-image*, z-image-*
    'wan',            // Wan video/image models
    'omni',           // omni (audio/video) models: qwen3-omni*, qwen3.5-omni*, qwen-omni-turbo
    'qwen3-tts',      // text-to-speech
    'tts',            // any TTS variant
    'asr',            // speech recognition: qwen3-asr*
    'qwen3-s2s',      // speech-to-speech
    's2s',            // any speech-to-speech variant
    'livetranslate',  // live (audio) translation: qwen3-livetranslate*, qwen3.5-livetranslate*
    'realtime',       // WebSocket-only realtime models: qwen-audio-3.1-realtime-plus (500s on chat/completions)
    'qwen-mt-',       // text translation models (use regular chat models instead)
    'ocr',            // OCR: qwen-vl-ocr*
    'captioner',      // image captioning
    'character',      // roleplay character variants: qwen-*-character
    'cosyvoice',      // voice
    '-vc-',           // voice cloning
    '-vd-',           // voice design
    'ccai',           // contact-center AI service
    'tingwu',         // transcription service (tongyi-tingwu*)
    '-slp',           // speech service
    'qwen2-7b',       // legacy small open model
    'mock',           // gateway test stubs: pre-mock_* (returns canned text)
    'skynet',         // tongyi-skynet-llm-fd: 500 'Service route not found'
    'decision-model', // structured decisions over the System One protocol: 400 'url error' on chat/completions
  ];
  return !excludePatterns.some(pattern => modelId.includes(pattern));
}

function _alibabaModelToModelDescription(alibabaModelId: string, created?: number): ModelDescriptionSchema {
  const md = fromManualMapping(_knownAlibabaChatModels, alibabaModelId, created, undefined, {
    idPrefix: alibabaModelId,
    label: llmsLabelUncurated(_alibabaFormatNewLabel(alibabaModelId)),
    description: 'Alibaba model (not yet curated).',
    contextWindow: null, // the list API returns ids only - no context to trust
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn],
    hidden: true, // editorial policy: hide uncatalogued models by default (title-cased label only if ever shown)
  });

  // Re-hide dated snapshots / preview aliases (super-matches against a curated base get un-hidden by fromManualMapping).
  // Exception: an id curated verbatim (e.g. deepseek-v4-pro-0813) is an explicit editorial pick and keeps its own `hidden`.
  const curatedVerbatim = _knownAlibabaChatModels.some(m => m.idPrefix === alibabaModelId);
  if (!md.hidden && !curatedVerbatim && (_ALIBABA_DATED_SNAPSHOT.test(alibabaModelId) || _ALIBABA_PREVIEW_ALIAS.test(alibabaModelId)))
    md.hidden = true;

  return md;
}

// Title-case an uncurated id for a cleaner fallback label, e.g. 'qwen3-coder-flash' -> 'Qwen3 Coder Flash'
function _alibabaFormatNewLabel(modelId: string): string {
  return modelId.replaceAll(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function _alibabaModelSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  // brings variants of the base model with it (startsWith)
  const aIndex = _knownAlibabaChatModels.findIndex(m => a.id.startsWith(m.idPrefix));
  const bIndex = _knownAlibabaChatModels.findIndex(m => b.id.startsWith(m.idPrefix));

  // 1. curated models before unknown
  if (aIndex !== -1 && bIndex === -1) return -1;
  if (aIndex === -1 && bIndex !== -1) return 1;

  if (aIndex !== -1 && bIndex !== -1) {
    // 2. different curated families: editorial order
    if (aIndex !== bIndex) return aIndex - bIndex;
    // 3. same family: the exact base first, then its dated/variant snapshots newest-first (ids embed the date)
    const aBase = a.id === _knownAlibabaChatModels[aIndex].idPrefix;
    const bBase = b.id === _knownAlibabaChatModels[bIndex].idPrefix;
    if (aBase !== bBase) return aBase ? -1 : 1;
    return b.id.localeCompare(a.id);
  }

  // 4. both unknown: newest editorial pubDate first, then id descending (API 'created' is unreliable for Alibaba)
  const aPub = a.pubDate || '', bPub = b.pubDate || '';
  if (aPub !== bPub) return bPub.localeCompare(aPub);
  return b.id.localeCompare(a.id);
}
