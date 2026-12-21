import { LLM_IF_NoTemperature, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { fromManualMapping, llmsDefineManualMappings, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * Max          Qwen Max -> 3.7 Max -> 3.8 Max, 3.8 Max 0902, Qwen4 Max
 * Plus         Qwen Plus -> 3.5 Plus -> 3.6 Plus -> 3.7 Plus
 * Flash        Qwen Flash, 3.5 Flash -> 3.6 Flash -> 3.7 Flash, 3.8 Flash
 * Open         3.5 397B-A17B, 122B-A10B, 35B-A3B, 27B; 3.6 35B-A3B, 27B; 3.8 2.4T-A95B, 27B; Qwen4 35B-A3B
 * Vision       Qwen3 VL Plus
 * Coder        Qwen3 Coder Flash -> 3.7 Plus
 * DeepSeek     V4 Pro -> V4 Pro 0813; V4 Flash 0731 -> V4.1 Flash, V4.1 Flash 1017 -> V4.1 Flash 1214      resold
 * GLM          5.1 -> 5.2, 5.3, 5.4                                                                        resold
 * GLM fast     5.2 Fast (preview), 5.3 Prime: the same model, 1.5-2x the output speed, 2x the price        resold
 * Kimi         K2.7 Code, K3, K3.1 Pro                                                                     resold
 * Not chat     image, video, Omni, speech, translation, OCR, captions, roleplay, embeddings: alibabaModelFilter
 * Gone         QwQ
 *
 * Qwen4        thinking turns off; 'high' is the default and a tier of its own, below 'max'
 * Qwen3.8      the first Qwen with an effort ladder, read here as Off / Low / Max. 2.4T-A95B cannot turn thinking off
 * Qwen3.7      takes reasoning_effort below 'max' and ignores it: thinking on or off only, as the older ones
 * GLM          5.3 and 5.4 think always; 5.2 has a ladder of its own, Off / Low / Max
 * Tiers        a tiered price steps input and output up by the request's input tokens
 * </lineup> */

/* <upkeep>
 * sources    alibabacloud.com/help/en/model-studio/: models, model-pricing (International = Singapore, USD), context-cache,
 *            billing-for-model-studio, and a page per model (qwen3-8-max for qwen3.8-max), the only one with the caps and the
 *            cache-hit price. They lag launches by weeks, and a model page can skip a region that the price table prices.
 *            curl -L -A "Mozilla/5.0" gets the tables in the HTML. Tiebreaker: openrouter.ai/api/v1/models/qwen/<id>/endpoints:
 *            its Alibaba endpoint has the International tiers, cache read, caps and modalities, and is often the only price of
 *            a new model; it may show a promotion, where this file keeps the list price
 * keys       ALIBABA_API_KEY
 * list       dashscope-intl.aliyuncs.com/compatible-mode/v1/models: id, created and owned_by only, so every price, cap and
 *            window here is editorial. It lists ids that 400 'The product is not activated' on our key (ZHIPU/GLM-5.3,
 *            kimi/kimi-k3, mindlab/macaron-v1.1-venti-pro): left uncurated
 * alive      a per-model free quota, once spent, masks probes. 403 AllocationQuota.FreeTierOnly: the id answers only on the
 *            free quota of our key (deepseek-v4-pro)
 * probe      max_tokens 999999 prints 'Range of max_tokens should be [1, N]', N by enable_thinking; an oversized prompt prints
 *            'Range of input length'. N is what the API accepts, not the cap: the model page and OpenRouter win when they agree.
 *            reasoning_effort is validated per model, and accepted is not honored: tell tiers apart by the prompt tokens of
 *            the hidden preamble, or by reasoning_tokens where it has none (GLM-5.2)
 * cache      implicit hit 20% of input, explicit write 125% and hit 10% (context-cache), except where the model page or the
 *            price table says otherwise: DeepSeek, Macaron, Qwen3.8, Qwen4, Kimi K3 and K3.1 Pro
 * remove     a retired line goes in _ALIBABA_DENY_LIST and is never listed
 * followers  hosts that cite these rows (`= alibaba.models.ts '<id>'`: Together, Fireworks, Cerebras, Modular); the 'alibaba'
 *            dialect in openai.chatCompletions.ts; names (openFamilyRegex in dMessageUtils.tsx); tokens.approximate.ts.
 *            No OpenRouter lookup, no Auto pick
 * </upkeep> */

// --- Alibaba Model ID inference (auto-derived from _knownAlibabaChatModels) ---
export type LlmsAlibabaModelId = typeof _knownAlibabaChatModels[number]['idPrefix'];

// Sources (updated 2026-12-04):
// - Models:  https://www.alibabacloud.com/help/en/model-studio/models
// - Pricing: https://www.alibabacloud.com/help/en/model-studio/model-pricing (International/Singapore, USD per 1M tokens)
// - Per-model pages carry the authoritative caps + cache-hit price, e.g. https://www.alibabacloud.com/help/en/model-studio/qwen3-8-max
// - Cache:   https://www.alibabacloud.com/help/en/model-studio/context-cache (implicit hit = 20% of input; explicit create 125% / hit 10%; DeepSeek,
//            MindLab Macaron and the qwen3.8/qwen4 lines excepted - their rates come off the model pages)
// - 'ZHIPU/GLM-5.3', 'kimi/kimi-k3' and 'mindlab/macaron-v1.1-venti-pro' are listed but 400 'The product is not activated' on our key: left uncurated (hidden).
// NOTES:
// - The live API returns only id/created/owned_by (no pricing/caps/context), so EVERYTHING here is editorial.
// - Alibaba uses tiered pricing keyed on the request's INPUT token count (both input and output prices step up).
// - Policy: curate the current best-per-tier lineup only; all uncatalogued models, dated snapshots
//   (-YYYY-MM-DD / -2507), and -preview/-latest aliases are hidden, UNLESS curated verbatim below - an exact
//   entry is an explicit editorial pick and carries its own `hidden` (see alibabaModelToModelDescription).
//   Retired lines are denied outright in alibabaModelFilter (_ALIBABA_DENY_LIST) and never listed.
// - Thinking control: thinking-capable models expose a 'Thinking' toggle (Off/On; unset = vendor default, usually on)
//   via _PS_Thinking, mapped to Qwen's `enable_thinking` in the 'alibaba' dialect (openai.chatCompletions.ts).
//   Verified live on qwen3.x + DashScope-hosted DeepSeek-V4 / GLM-5.2. Kimi K2.7 Code is always-on (reasoning flag, no toggle).

// 'Thinking' toggle backed by Qwen's binary enable_thinking - renders as Off ('none') / On ('high') / Default (unset).
const _PS_Thinking: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
] as const;

// [DeepSeek, 2026-08-14] DashScope-hosted DeepSeek V4 additionally honors 'reasoning_effort' (live-probed: same 3 template
// tiers as DeepSeek-direct - low < high(=medium/xhigh) < max via the hidden-preamble fingerprint; flash-0731 collapses max
// onto high). The 'alibaba' dialect sends enable_thinking for the toggle and reasoning_effort only for low/max.
const _PS_DeepSeekEffort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
] as const;

// [GLM, 2026-08-16] DashScope-hosted GLM-5.2 also honors 'reasoning_effort' (live-ablated, n=15/arm, no prompt-token fingerprint
// here - tiers from reasoning_tokens): none/minimal = off | low = medium = high (~550-660 tokens, the reduced tier) | xhigh = max
// = default (~1.0-1.1K, ~1.85x) - Z.ai's documented native mapping. Through the 'alibaba' dialect (reasoning_effort sent only for
// low/max) this yields exactly one value per behavior: Off / Low (reduced) / Max (= Default). 'high' would emit only
// enable_thinking:true, i.e. a duplicate of Default, so it is left out.
const _PS_GlmEffort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'max'] },
] as const;

// [Qwen, 2026-08-17] Qwen3.8 is the first Qwen generation with a real reasoning_effort ladder (model card: xhigh default /
// medium / low). DashScope validates it per model: qwen3.8-* accept none|minimal|low|medium|high|xhigh|max, qwen3.7-* the same
// minus 'max' but ignore it (live-ablated: no per-tier fingerprint on 3.7, only none/minimal turn thinking off - keep _PS_Thinking
// there). On qwen3.8 the hidden-preamble prompt-token fingerprint groups the values as: off {none} | {medium} | reduced
// {low, minimal} | top {high, xhigh, max, unset}. Through the 'alibaba' dialect (reasoning_effort sent only for low/max) that is
// Off / Low / Max (= Default); 'medium' is not expressible by llmVndMiscEffort and 'high' would duplicate Default.
const _PS_Qwen38Effort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'max'] },
] as const;

// Same ladder minus Off: the open-weights id rejects enable_thinking:false ('the value of the enable_thinking parameter is
// restricted to True', live 2026-08-17), so offering it would 400.
const _PS_Qwen38EffortAlwaysOn: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['low', 'max'] },
] as const;

// Qwen4 defaults to high, below xhigh (API alias: max). The adapter's high sends only enable_thinking:true,
// so unlike Qwen3.8 it is a distinct middle tier. Both Qwen4 models also support turning thinking off.
const _PS_Qwen4Effort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
] as const;

// [Kimi, 2026-08-24] DashScope-hosted Kimi K3 honors 'reasoning_effort' as well (live-ablated, n=2/arm; the hidden-preamble
// prompt-token fingerprint groups the values as: off {none, minimal} | reduced {low, medium, high} | top {xhigh, max, unset}).
// Through the 'alibaba' dialect (reasoning_effort sent only for low/max) that is Off / Low / Max (= Default).
const _PS_KimiEffort: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'max'] },
] as const;

const _knownAlibabaChatModels = llmsDefineManualMappings([

  // --- Qwen flagship / current generation ---
  {
    // Next-generation flagship, listed on OpenRouter 2026-11-16 (on /v1/models since 2026-11-18).
    // Effort: DashScope accepts the 8-value enum, the model serves low < high (default) < xhigh = max.
    idPrefix: 'qwen4-max',
    label: 'Qwen4 Max',
    parameterSpecs: _PS_Qwen4Effort,
    pubDate: '20261116',
    description: 'Next-generation Qwen flagship: multimodal (text, image, video input) with deep reasoning, for coding, frontend design and complex agentic tasks. 1M context.',
    contextWindow: 1000000, // 1M (model page; live input cap 983,616 with thinking on)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K (model page: 262,144 with thinking on)
    chatPrice: { input: 1.50, output: 4.50, cache: { read: 0.075 } }, // cache-hit input per the price table (5%; write 5m 1.875 / 1h 3.00)
  },
  {
    // https://www.alibabacloud.com/help/en/model-studio/qwen4-35b-a3b
    // Live 2026-12-04: streaming, vision, tools, thinking off/low/high/max accepted. max_tokens validation is permissive;
    // use the model page's output cap. Singapore prices agree with the live price table (search caches still show $0.48 out).
    idPrefix: 'qwen4-35b-a3b',
    label: 'Qwen4 35B-A3B',
    parameterSpecs: _PS_Qwen4Effort,
    pubDate: '20261204',
    description: 'Open-weights Qwen4 multimodal model: 35B sparse MoE with 3B active parameters. 1M context, adjustable thinking, and image/video understanding.',
    contextWindow: 1000000,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K in either mode; model page allows 256K with thinking on
    chatPrice: { input: 0.06, output: 0.36, cache: { read: 0.003 } },
  },
  {
    // GA 2026-08-03 (id live in /v1/models); pubDate keeps the 2026-07-19 `qwen3.8-max-preview` Token-Plan availability.
    // Caps live-probed 2026-08-04: input cap 991,808, vision/fn/thinking all OK, thinking on by default.
    idPrefix: 'qwen3.8-max',
    label: 'Qwen3.8 Max',
    parameterSpecs: _PS_Qwen38Effort,
    pubDate: '20260719',
    description: 'Flagship 2.4T-parameter sparse MoE multimodal model with 1M context, thinking, and vision/video understanding.',
    contextWindow: 1000000, // 1M (live-probed input cap: 991,808)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K (live-probed with thinking on; 64K with thinking off)
    chatPrice: { input: 2.00, output: 6.00, cache: { read: 0.25 } }, // cache-hit input per the model page (not the 20% rule)
    benchmark: { cbaElo: 1484 }, // lmarena: qwen3.8-max
  },
  {
    // Upgraded snapshot (alias qwen3.8-max-2026-09-02), listed 2026-09-02: engineering-scale coding, multi-tool orchestration and vision
    // refined; same 1M window, thinking and tool surface. Curated verbatim and visible because the base id has not moved onto it
    // (2026-10-21: base and 0902 still sample distinct outputs live, though OpenRouter folded qwen3.8-max into its 0902 slug).
    // Live-probed 2026-09-02: input cap 991,808, 128K out in both modes, vision + tools OK, thinking on by default, enable_thinking:false
    // accepted, reasoning_effort validated with the full 7-value enum. Same $2/$6 + 0.25 cache-hit row on the Intl table and model page.
    idPrefix: 'qwen3.8-max-0902',
    label: 'Qwen3.8 Max 0902',
    parameterSpecs: _PS_Qwen38Effort,
    pubDate: '20260902',
    description: 'Upgraded 0902 snapshot of Qwen3.8 Max: stronger engineering-scale coding, agent tool orchestration, and visual understanding. 1M context, thinking, vision/video.',
    contextWindow: 1000000, // 1M (live-probed input cap: 991,808)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K (live-probed max_tokens range, thinking on and off)
    chatPrice: { input: 2.00, output: 6.00, cache: { read: 0.25 } },
  },
  {
    // Open-weights release of the Qwen3.8 flagship (live 2026-08-13). Its model page (published 2026-08-13), the Intl price
    // table (row added by 2026-09-02) and Alibaba's OpenRouter endpoint agree: $2/$6, implicit cache-hit 0.25,
    // 991,808 max input / 1M context / 128K out, text-only. Thinking cannot be turned off (see _PS_Qwen38EffortAlwaysOn).
    idPrefix: 'qwen3.8-2.4t-a95b',
    label: 'Qwen3.8 2.4T-A95B',
    parameterSpecs: _PS_Qwen38EffortAlwaysOn,
    pubDate: '20260812',
    description: 'Open-weights release of the Qwen3.8 flagship: 2.4T sparse MoE, ~95B active. Text-only serving with 1M context and always-on thinking.',
    contextWindow: 1000000, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K
    chatPrice: { input: 2.00, output: 6.00, cache: { read: 0.25 } },
  },
  {
    // Open-weights dense VL model of the Qwen3.8 line (Apache-2.0, 2026-08-14); DashScope only started serving it after the
    // 08-17 pass. Model page (published 2026-08-19) + live probes agree: 991,808 max input (983,616 thinking) / 1M context /
    // 128K out / 256K max CoT, $0.5/$3 Singapore with the 20% implicit-cache rule. Intl price table row added by 2026-09-02.
    idPrefix: 'qwen3.8-27b',
    label: 'Qwen3.8 27B',
    parameterSpecs: _PS_Qwen38Effort, // full ladder + enable_thinking:false all accepted (live-ablated 2026-08-24, same buckets as qwen3.8-max)
    pubDate: '20260814',
    description: 'Open-weights 27B dense vision-language model of the Qwen3.8 line. 1M context, thinking, image/video input.',
    contextWindow: 1000000, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K (max_tokens range live-probed)
    chatPrice: { input: 0.50, output: 3.00, cache: { read: 0.10 } },
    benchmark: { cbaElo: 1436 }, // lmarena: qwen3.8-27b
  },
  {
    // Latest Flash tier (listed 2026-08-26). Flat pricing - no input-length tiers, unlike qwen3.7-flash. Caps from the
    // model page + live probes 2026-08-31: input cap 991,808 (983,616 thinking), 128K out, 256K max CoT; vision path
    // enabled; enable_thinking:false works; reasoning_effort validated per-model (bogus values 400 with the full enum).
    idPrefix: 'qwen3.8-flash',
    label: 'Qwen3.8 Flash',
    parameterSpecs: _PS_Qwen38Effort,
    pubDate: '20260826',
    description: 'Latest fast multimodal model of the Qwen3.8 line: 1M context, thinking (on by default), vision/video, 128K output.',
    contextWindow: 1000000, // 1M (model page; live input cap 991,808)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K (model page + max_tokens range probe)
    chatPrice: { input: 0.15, output: 0.47, cache: { read: 0.016 } }, // Singapore model-page rates (flat); OR's Alibaba endpoint agrees
  },
  {
    idPrefix: 'qwen3.7-max',
    label: 'Qwen3.7 Max',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260622',
    description: 'Flagship agent model with native extended thinking and 1M context. Text-only; strong at coding, productivity, and long-horizon autonomous tasks.',
    contextWindow: 1000000, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning], // text-only (no vision)
    maxCompletionTokens: 131072, // 128K (model page + live probe)
    chatPrice: { input: 2.50, output: 7.50, cache: { read: 0.50 } }, // implicit cache hit 0.50 (explicit hit 0.25)
    benchmark: { cbaElo: 1474 }, // lmarena: qwen3.7-max-preview (same model, pre-GA id)
    hidden: true, // superseded by qwen3.8-max and qwen4-max, both cheaper
  },
  {
    idPrefix: 'qwen3.7-plus',
    label: 'Qwen3.7 Plus',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260601',
    description: 'Multimodal agent model with 1M context, native thinking, and vision/video understanding. Lower cost than Max.',
    contextWindow: 1000000, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K (model page + live probe)
    chatPrice: {
      input: [{ upTo: 256000, price: 0.40 }, { upTo: null, price: 1.20 }],
      output: [{ upTo: 256000, price: 1.60 }, { upTo: null, price: 4.80 }],
    }, // implicit cache: 0.08 (<=256K) / 0.24 (>256K)
    benchmark: { cbaElo: 1455 }, // lmarena: qwen3.7-plus
  },
  {
    idPrefix: 'qwen3.7-flash',
    label: 'Qwen3.7 Flash',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260715', // from the qwen3.7-flash-2026-07-15 snapshot id (API 2026-07-24)
    description: 'Latest fast multimodal model with 1M context, thinking (on by default), vision, and 128K output.',
    contextWindow: 1000000, // 1M (live-probed input cap: 983,616)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning], // all live-probed 2026-07-24
    maxCompletionTokens: 131072, // 128K (model page + max_tokens range probe; OpenRouter still says 64K)
    chatPrice: {
      input: [{ upTo: 32000, price: 0.03 }, { upTo: 256000, price: 0.10 }, { upTo: null, price: 0.20 }],
      output: [{ upTo: 32000, price: 0.13 }, { upTo: 256000, price: 0.40 }, { upTo: null, price: 0.80 }],
    }, // Intl price table (row added by 2026-09-02), model page and Alibaba's own OpenRouter endpoint agree. implicit cache: 0.006 / 0.02 / 0.04
  },
  {
    idPrefix: 'qwen3.6-flash',
    label: 'Qwen3.6 Flash',
    parameterSpecs: _PS_Thinking,
    pubDate: '20260622',
    description: 'Fast, cost-effective multimodal model with 1M context, near-flagship quality, vision/video, and built-in tools.',
    contextWindow: 1000000, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 65536, // 64K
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
    description: 'Current vision-language model with strong visual reasoning and thinking. Tiered pricing by input length (up to 256K).',
    contextWindow: 262144, // 256K
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 32768,
    chatPrice: {
      input: [{ upTo: 32000, price: 0.20 }, { upTo: 128000, price: 0.30 }, { upTo: null, price: 0.60 }],
      output: [{ upTo: 32000, price: 1.60 }, { upTo: 128000, price: 2.40 }, { upTo: null, price: 4.80 }],
    },
  },

  // --- Superseded generations, short-form curation (2026-08-14 triage; all hidden) ---
  // Prices = Intl/Singapore list; contexts/output caps from OpenRouter's Alibaba endpoints (out = 64K unless noted).
  {
    idPrefix: 'qwen3.6-plus', label: 'Qwen3.6 Plus', pubDate: '20260402', hidden: true,
    description: 'Previous Plus tier, superseded by Qwen3.7 Plus. 1M context, thinking, vision.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 1000000, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: [{ upTo: 256000, price: 0.50 }, { upTo: null, price: 2.00 }], output: [{ upTo: 256000, price: 3.00 }, { upTo: null, price: 6.00 }] },
  },
  {
    idPrefix: 'qwen3.6-35b-a3b', label: 'Qwen3.6 35B-A3B', pubDate: '20260427', hidden: true,
    description: 'Open 35B-A3B MoE multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.375, output: 2.25 },
  },
  {
    idPrefix: 'qwen3.6-27b', label: 'Qwen3.6 27B', pubDate: '20260427', hidden: true,
    description: 'Open 27B dense multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.60, output: 3.60 },
  },
  {
    idPrefix: 'qwen3.5-plus', label: 'Qwen3.5 Plus', pubDate: '20260215', hidden: true,
    description: 'Former Plus tier, superseded by Qwen3.6/3.7 Plus. 1M context, thinking, vision.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 1000000, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: [{ upTo: 256000, price: 0.40 }, { upTo: null, price: 0.50 }], output: [{ upTo: 256000, price: 2.40 }, { upTo: null, price: 3.00 }] },
  },
  {
    idPrefix: 'qwen3.5-flash', label: 'Qwen3.5 Flash', pubDate: '20260223', hidden: true,
    description: 'Former Flash tier, superseded by Qwen3.6/3.7 Flash. 1M context, thinking, vision.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 1000000, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.10, output: 0.40, cache: { read: 0.02 } }, // 20% implicit-hit rule
  },
  {
    idPrefix: 'qwen3.5-397b-a17b', label: 'Qwen3.5 397B-A17B', pubDate: '20260216', hidden: true,
    description: 'Open 397B-A17B MoE multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.60, output: 3.60 },
  },
  {
    idPrefix: 'qwen3.5-122b-a10b', label: 'Qwen3.5 122B-A10B', pubDate: '20260225', hidden: true,
    description: 'Open 122B-A10B MoE multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.40, output: 3.20 },
  },
  {
    idPrefix: 'qwen3.5-35b-a3b', label: 'Qwen3.5 35B-A3B', pubDate: '20260225', hidden: true,
    description: 'Open 35B-A3B MoE multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.25, output: 2.00 },
  },
  {
    idPrefix: 'qwen3.5-27b', label: 'Qwen3.5 27B', pubDate: '20260225', hidden: true,
    description: 'Open 27B dense multimodal with thinking. 256K context.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 262144, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 0.30, output: 2.40 },
  },
  {
    idPrefix: 'qwen3-coder-flash', label: 'Qwen3 Coder Flash', pubDate: '20250728', hidden: true,
    description: 'Former budget coder, superseded by Qwen3.7 Plus. 1M context, non-thinking.',
    contextWindow: 1000000, maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn],
    chatPrice: { input: [{ upTo: 32000, price: 0.30 }, { upTo: 128000, price: 0.50 }, { upTo: 256000, price: 0.80 }, { upTo: null, price: 1.60 }], output: [{ upTo: 32000, price: 1.50 }, { upTo: 128000, price: 2.50 }, { upTo: 256000, price: 4.00 }, { upTo: null, price: 9.60 }] },
  },

  // --- Qwen stable commercial aliases (legacy naming; auto-point to the latest snapshot) ---
  // Hidden by default: superseded by the qwen3.x line above and no longer on Alibaba's "recommended" list. Still selectable from the admin list.
  {
    idPrefix: 'qwen-max',
    label: 'Qwen Max',
    description: 'Best quality of the stable commercial line. 32K context.',
    contextWindow: 32768,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn],
    maxCompletionTokens: 8192,
    chatPrice: { input: 1.60, output: 6.40 },
    hidden: true, // legacy alias, superseded by qwen3.7-max
  },
  {
    idPrefix: 'qwen-plus',
    label: 'Qwen Plus',
    parameterSpecs: _PS_Thinking,
    description: 'Balanced quality, speed, and cost with hybrid thinking. 1M context.',
    contextWindow: 1000000, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 32768,
    chatPrice: {
      input: [{ upTo: 256000, price: 0.40 }, { upTo: null, price: 1.20 }],
      output: [{ upTo: 256000, price: 1.20 }, { upTo: null, price: 3.60 }],
    },
    hidden: true, // legacy alias, superseded by qwen3.x (note: still actively maintained by Alibaba if you want it visible)
  },
  {
    idPrefix: 'qwen-flash',
    label: 'Qwen Flash',
    parameterSpecs: _PS_Thinking,
    description: 'Fast and very low cost with hybrid thinking. 1M context.',
    contextWindow: 1000000, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 32768,
    chatPrice: {
      input: [{ upTo: 256000, price: 0.05 }, { upTo: null, price: 0.25 }],
      output: [{ upTo: 256000, price: 0.40 }, { upTo: null, price: 2.00 }],
    },
    hidden: true, // legacy alias, superseded by qwen3.6-flash
  },

  // --- Third-party models resold by Alibaba Model Studio (Alibaba's own pricing; labeled to disambiguate from our native vendors) ---
  // DeepSeek on DashScope: dated snapshots are listed ALONGSIDE the undated ids (each with its own free-tier quota), unlike
  // api.deepseek.com, which only exposes undated ids and swaps checkpoints in place behind them. Alibaba does not print the
  // "Currently equivalent to <snapshot>" note it uses for Qwen on the DeepSeek rows, so which checkpoint the undated ids
  // serve is undocumented - hence the 0813 and 1214 snapshots are curated visible, as the pinnable routes here.
  // Prices: the GA snapshots (-0813, -0731) moved to peak/off-peak billing on 2026-08-17 (Intl table + model pages; peak is 08:00-22:00
  // UTC+8 per the Intl table) at exactly DeepSeek-direct's card, off-peak = half. chatPrice carries the PEAK
  // card, as in deepseek.models.ts (no time dimension in the schema; off-peak requests are over-shown 2x). The undated deepseek-v4-pro
  // keeps its flat rate, above the 0813 snapshot; deepseek-v4.1-flash and its -1017 and -1214 snapshots are peak/off-peak from their listing.
  {
    // V4.1-Flash 1214 snapshot (listed 2026-12-15): parallel tool calls, stronger computer use; same 552B MoE and card as 1017.
    // Live-probed 2026-12-15: image input with thinking off, reasoning_effort 'none' and 'high' accepted.
    idPrefix: 'deepseek-v4.1-flash-1214',
    label: 'DeepSeek V4.1 Flash 1214 (Alibaba)',
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20261214',
    description: 'DeepSeek V4.1 Flash 1214 snapshot served via Alibaba Model Studio. Parallel tool calls for faster agentic tasks and stronger computer use. Multimodal 552B MoE with 1M context, native image input, and thinking on by default.',
    contextWindow: 1_000_000, // 1M, as the 1017 snapshot
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K house cap; the model page states 393216 (384K)
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } }, // peak card, same as -1017 (Intl table, 2026-12-15)
    benchmark: { cbaElo: 1474 }, // lmarena: deepseek-v4.1-flash-20260910-max, 2026-11-22 board (off the 2026-12-15 board); no 1214 row
  },
  {
    // V4.1-Flash 1017 snapshot (listed 2026-10-18): self-feedback RL, gains on
    // Terminal-Bench 4.0 / DeepSWE v1.1 / ProgramBench with shorter outputs; same 552B MoE, image input, 1M in / 384K out.
    // Live-probed 2026-10-21: image input with thinking on and off, tools OK, enable_thinking:false works, reasoning_effort enum
    // none|minimal|low|medium|high|xhigh|max|ultra with no per-tier preamble tell, max_tokens not range-checked.
    idPrefix: 'deepseek-v4.1-flash-1017',
    label: 'DeepSeek V4.1 Flash 1017 (Alibaba)',
    hidden: true, // superseded by deepseek-v4.1-flash-1214
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20261017',
    description: 'DeepSeek V4.1 Flash 1017 snapshot served via Alibaba Model Studio. Stronger agentic coding with shorter outputs. Multimodal 552B MoE with 1M context, native image input, and thinking on by default.',
    contextWindow: 1_000_000, // 1M (live-probed: 'Range of input length should be [1, 1000000]')
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K house cap; the model page states 393216 (384K)
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } }, // peak card, same as deepseek-v4.1-flash (Intl table + model page)
    benchmark: { cbaElo: 1474 }, // lmarena: deepseek-v4.1-flash-20260910-max, 2026-11-22 board (off the 2026-12-15 board); no 1017 row
  },
  {
    // V4.1-Flash on DashScope (DeepSeek GA 2026-09-10): 552B MoE, native image input. Same probe results as the 1017 snapshot
    // ('none' effort now accepted too); OR's Alibaba endpoint still names this undated id 20260910.
    idPrefix: 'deepseek-v4.1-flash',
    label: 'DeepSeek V4.1 Flash (Alibaba)',
    hidden: true, // superseded by deepseek-v4.1-flash-1214
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20260910', // DeepSeek V4.1-Flash GA, not the DashScope listing
    description: 'DeepSeek V4.1 Flash served via Alibaba Model Studio. Multimodal 552B MoE with 1M context, native image input, and thinking on by default.',
    contextWindow: 1_000_000, // 1M (model page: 1,000,000 max input)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K house cap; the model page states 393216 (384K)
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } }, // peak card (Singapore: busy 0.3/1.2 hit 0.006, idle half); matches DeepSeek-direct, cache-hit fixed in all regions per context-cache
    benchmark: { cbaElo: 1474 }, // lmarena: deepseek-v4.1-flash-20260910-max, 2026-11-22 board (off the 2026-12-15 board)
  },
  {
    idPrefix: 'deepseek-v4-pro',
    label: 'DeepSeek V4 Pro (Alibaba)',
    hidden: true, // superseded by the 0813 GA entry below; this undated id is also free-tier-quota-bound here (403 AllocationQuota.FreeTierOnly on live probe, 2026-08-14) while 0813 bills normally
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20260424', // = deepseek.models.ts 'deepseek-v4-pro' (upstream launch, not the DashScope listing; which checkpoint this undated id serves is undocumented - see the note above)
    description: 'DeepSeek V4 Pro served via Alibaba Model Studio (Alibaba pricing, well above DeepSeek-direct). 1M context, thinking.',
    contextWindow: 1_000_000, // 1M (Alibaba serves a decimal 1M window, not DeepSeek-direct's 1,048,576)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K house cap; the model page states 393216 (384K)
    chatPrice: { input: 2.40, output: 4.80, cache: { read: 0.20 } },
    benchmark: { cbaElo: 1458 }, // lmarena: deepseek-v4-pro
  },
  {
    // GA release of V4 Pro (2026-08-13), superseding the April preview: same 1.6T/49B MoE, re-post-trained for agentic work
    // with a DSpark speculative-decoding module attached. Large agentic deltas vs the preview (DeepSWE 62.7 vs 12.8,
    // Terminal Bench 2.1 87.9 vs 72.1); raw-knowledge gains are small (HLE without tools 42.7 vs 37.7).
    idPrefix: 'deepseek-v4-pro-0813',
    label: 'DeepSeek V4 Pro 0813 (Alibaba)',
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20260813',
    description: 'DeepSeek V4 Pro GA (0813) served via Alibaba Model Studio. Much stronger agentic and tool use than the April preview. 1M context, thinking.',
    contextWindow: 1_000_000, // 1M (live-probed: 'Range of input length should be [1, 1000000]')
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning], // text-only (no vision); thinking on by default
    maxCompletionTokens: 131072, // 128K house cap; the model page states 393216 (384K)
    chatPrice: { input: 1.32, output: 3.96, cache: { read: 0.132 } }, // peak card (Singapore model page: busy 1.32/3.96 hit 0.132, idle 0.66/1.98 hit 0.066); was flat 2.40/4.80 before 2026-08-17
    benchmark: { cbaElo: 1464 }, // lmarena: deepseek-v4-pro-high-20260813 (ranked, 9.5k votes, 2026-12-15)
  },
  {
    // pinnable 0731 revision (re-post-train, same arch/size; structured outputs unsupported per its page); curated so it lists with a clean label
    idPrefix: 'deepseek-v4-flash-0731',
    label: 'DeepSeek V4 Flash 0731 (Alibaba)',
    parameterSpecs: _PS_DeepSeekEffort,
    pubDate: '20260731',
    description: 'DeepSeek V4 Flash 0731 revision served via Alibaba Model Studio. 1M context, thinking.',
    contextWindow: 1_000_000, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K house cap; the model page states 393216 (384K)
    chatPrice: { input: 0.44, output: 1.32, cache: { read: 0.044 } }, // peak card (Singapore model page: busy 0.44/1.32 hit 0.044, idle 0.22/0.66 hit 0.022); was flat 0.20/0.40 before 2026-08-17
    benchmark: { cbaElo: 1436 }, // lmarena: deepseek-v4-flash
    hidden: true, // superseded by deepseek-v4.1-flash
  },
  {
    // Live 2026-12-04: streaming, vision and tools work; thinking is compulsory, low/max accepted, max_tokens capped at 128K.
    // Alibaba has no model-page or price-table row yet. Keep pricing unknown instead of copying another provider's rates.
    idPrefix: 'glm-5.4',
    label: 'GLM-5.4 (Alibaba)',
    parameterSpecs: _PS_Qwen38EffortAlwaysOn,
    pubDate: '20261123', // Z.ai release, not the DashScope listing
    description: 'Z.ai GLM-5.4 served via Alibaba Model Studio. Loop Transformer flagship for coding and multi-step reasoning, with image input and always-on thinking. 1M context.',
    contextWindow: 1048576, // upstream model limit, matching zai.models.ts
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072,
  },
  {
    idPrefix: 'glm-5.3',
    label: 'GLM-5.3 (Alibaba)',
    parameterSpecs: _PS_Qwen38EffortAlwaysOn, // same shape: enable_thinking:false 400s ('restricted to True'), reasoning_effort low|high|max only
    pubDate: '20260814', // = zai.models.ts 'glm-5.3' (Z.ai release, not the DashScope listing)
    description: 'Zhipu GLM-5.3 served via Alibaba Model Studio. 1M context, always-on thinking.',
    contextWindow: 1048576, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning], // text-only (image parts are dropped)
    maxCompletionTokens: 131072, // 128K
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.28 } },
    benchmark: { cbaElo: 1481 }, // lmarena: glm-5.3-max
  },
  {
    // GLM-5.3 on Alibaba's Fast mode (Prime: 1.5-2x output TPS, same token billing - model-studio/prime-mode), listed 2026-09-28.
    // No model page (glm-5-3-prime 404s), no price row, and the Prime page still names only glm-5.2-fast-preview: price from
    // Alibaba's own OpenRouter endpoint (2.80/8.80, hit 0.56 = 2x glm-5.3, the glm-5.2-fast ratio). Live-probed 2026-10-13: input
    // range [1, 1048576], max_tokens [1, 131072], enable_thinking restricted to True, reasoning_effort low|high|max, tools OK.
    idPrefix: 'glm-5.3-prime',
    label: 'GLM-5.3 Prime (Alibaba)',
    parameterSpecs: _PS_Qwen38EffortAlwaysOn, // same surface as glm-5.3
    pubDate: '20260921', // OpenRouter's canonical slug z-ai/glm-5.3-prime-20260921
    description: 'Zhipu GLM-5.3 on Alibaba\'s fast-serving tier (Prime): same model, 1.5-2x output speed, 2x price. 1M context, always-on thinking.',
    contextWindow: 1048576, // 1M (live-probed: 'Range of input length should be [1, 1048576]'; OpenRouter rounds to 1,000,000)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning], // text-only, like glm-5.3
    maxCompletionTokens: 131072, // 128K (live-probed max_tokens range)
    chatPrice: { input: 2.80, output: 8.80, cache: { read: 0.56 } },
  },
  {
    idPrefix: 'glm-5.2',
    label: 'GLM-5.2 (Alibaba)',
    parameterSpecs: _PS_GlmEffort,
    pubDate: '20260616', // = zai.models.ts 'glm-5.2' (Z.ai release, not the DashScope listing)
    description: 'Zhipu GLM-5.2 served via Alibaba Model Studio. 1M context, thinking.',
    contextWindow: 1048576, // 1M
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.28 } }, // repriced 2026-07-24 (was 1.10/3.851); implicit hit 0.28 on the Singapore model page since 2026-09-02 (was 0.35 = 25%; the Global regions still print 25% of 1.10)
    benchmark: { cbaElo: 1475 }, // lmarena: glm-5.2-max
  },
  {
    idPrefix: 'glm-5.2-fast',
    label: 'GLM-5.2 Fast (Alibaba)',
    parameterSpecs: _PS_Thinking, // effort tiers unverified on the fast tier (free-quota-only on our key), binary toggle kept
    pubDate: '20260710',
    description: 'Zhipu GLM-5.2 fast-serving tier via Alibaba Model Studio (preview). Same model, lower latency, ~2x price.',
    contextWindow: 1048576, // 1M (model page https://www.alibabacloud.com/help/en/model-studio/glm-5-2-fast, verified 2026-08-16)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // 128K (live-probed 2026-07-24)
    chatPrice: { input: 2.80, output: 8.80, cache: { read: 0.56 } }, // Intl/Singapore price-table rows; implicit hit 0.56 on the model page's new Singapore row (2026-09-02; Beijing still 0.55 on 2.2 = 25%)
    hidden: true, // preview-only for now (live id: glm-5.2-fast-preview, still preview 2026-08-16); un-hide when GA
  },
  {
    idPrefix: 'glm-5.1', label: 'GLM-5.1 (Alibaba)', pubDate: '20260407', hidden: true,
    description: 'Zhipu GLM-5.1 served via Alibaba Model Studio, superseded by GLM-5.2. 200K context, thinking.',
    parameterSpecs: _PS_Thinking,
    contextWindow: 202745, maxCompletionTokens: 131072, // 202,745 in (model page + live 'Range of input length' probe 2026-08-16; 169,984 with thinking on) / 128K out
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.28 } }, // cache = 20% implicit-hit rate per the model page (0.165 on 0.825, all regions)
  },
  {
    // K3 with scaled-up post-training. Model page + Intl price table: Singapore $2/$10, cache hit 0.20, 1,048,576 in / out.
    // Curated so this id does not inherit kimi-k3 ($3/$15) by prefix match.
    idPrefix: 'kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro (Alibaba)',
    parameterSpecs: _PS_KimiEffort, // same Off / Low / Max buckets as kimi-k3
    pubDate: '20261023', // = moonshot.models.ts 'kimi-k3.1-pro' (Moonshot release, not the DashScope listing)
    description: 'Moonshot Kimi K3.1 Pro served via Alibaba Model Studio. K3 with scaled-up post-training: stronger coding and long-horizon agentic work. Multimodal, thinking on by default, 1M context.',
    contextWindow: 1048576, // 1M (live-probed: 'Range of input length should be [1, 1048576]')
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_NoTemperature], // temperature: same 400 as kimi-k3
    maxCompletionTokens: 131072, // house cap; live ceiling is 1,048,576 (= context window)
    chatPrice: { input: 2.00, output: 10.00, cache: { read: 0.20 } },
    benchmark: { cbaElo: 1484 }, // lmarena: kimi-k3.1-pro-max
  },
  {
    // Live on DashScope since the 08-17 pass; model page published 2026-08-24. Singapore $3/$15 with implicit cache 0.30
    // (10% of input here, not the usual Kimi 20%); Intl price-table row added by 2026-10-13. Unlike K2.7 Code, thinking can be turned off.
    idPrefix: 'kimi-k3',
    label: 'Kimi K3 (Alibaba)',
    parameterSpecs: _PS_KimiEffort,
    pubDate: '20260716', // = moonshot.models.ts 'kimi-k3' (Moonshot release, not the DashScope listing)
    description: 'Moonshot Kimi K3 flagship served via Alibaba Model Studio. Multimodal, thinking on by default, 1M context.',
    contextWindow: 1048576, // 1M (live-probed: 'Range of input length should be [1, 1048576]')
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_NoTemperature], // temperature other than 0 / 0.6 / 1 400s: "Parameter 'temperature'=0.5 is not supported for kimi-k3 model"
    maxCompletionTokens: 131072, // house cap; live ceiling is 1,048,576 (= context window)
    chatPrice: { input: 3.00, output: 15.00, cache: { read: 0.30 } },
    benchmark: { cbaElo: 1488 }, // lmarena: kimi-k3-max
  },
  {
    idPrefix: 'kimi-k2.7-code',
    label: 'Kimi K2.7 Code (Alibaba)',
    pubDate: '20260612', // = moonshot.models.ts 'kimi-k2.7-code' (Moonshot release, not the DashScope listing)
    description: 'Moonshot Kimi K2.7 Code served via Alibaba Model Studio. Multimodal, always-on thinking, 256K context.',
    contextWindow: 262144, // 256K
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 131072, // house cap; live ceiling is 262144 (256K, = context window)
    chatPrice: { input: 0.95, output: 4.00, cache: { read: 0.19 } }, // repriced 2026-07-24 (was 0.8939/3.7131); cache = 20% implicit-hit rule (explicit: create 1.1875 / read 0.095)
  },

]);


// Hide dated snapshots (-YYYY-MM-DD or -2507) and -preview/-latest aliases, even when they prefix-match a curated model
const _ALIBABA_DATED_SNAPSHOT = /(?:-\d{4}-\d{2}-\d{2}|-\d{4})$/;
const _ALIBABA_PREVIEW_ALIAS = /-(?:preview|latest)$/;

// Editorial deny list: retired 2025-era chat lines dropped from the list entirely (matched by exact id or 'id-' prefix)
const _ALIBABA_DENY_LIST = [
  'qwq-plus',                       // QwQ reasoning-era line (qwq-plus-2025-03-05 still listed)
];

export function alibabaModelFilter(modelId: string): boolean {
  // drop denied ids outright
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
  ];
  return !excludePatterns.some(pattern => modelId.includes(pattern));
}

export function alibabaModelToModelDescription(alibabaModelId: string, created?: number): ModelDescriptionSchema {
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

export function alibabaModelSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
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
