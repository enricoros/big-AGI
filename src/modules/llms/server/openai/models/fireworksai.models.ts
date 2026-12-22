import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { serverCapitalizeFirstLetter } from '~/server/wire';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import type { KnownModel, ManualMappings } from '../../models.mappings';
import { formatPubDate, fromManualMapping, llmsDefineManualMappings, llmsDefineModels } from '../../models.mappings';

// --- FireworksAI Model ID inference (auto-derived from _fireworksModels and _fireworksRouters) ---
export type LlmsFireworksAIModelId = typeof _fireworksModels[number]['idPrefix'] | typeof _fireworksRouters[number]['idPrefix'];
import { wireFireworksAIListOutputSchema } from '../wiretypes/fireworksai.wiretypes';


/* <lineup>
 * DeepSeek     V4.1 Flash -> 1017 -> 1214
 * Kimi         K3, K3.1 Pro; Ember-1, Fireworks' own, built on K3
 * GLM          5.3, 5.3 Flash
 * Qwen         3.8 Max, 3.8 2.4T-A95B (one deployment), 4 Max
 * MiniMax      M3 -> M4; M3.1 Flash
 * Others       Muse Spark Open, Hy4 Flash, Inkling 2 Small, Inkling 2 Mini, Nemotron 3 Ultra, Nemotron 3.5 Lightning
 * Router       Nexus Auto ('auto'): per turn, the open model predicted to answer well at the lowest cost
 * Gone         GLM 5.2, gpt-oss-120b, Inkling (for Muse Spark Open), DeepSeek V4 Flash, Kimi K2.5
 *
 * Routers      accounts/fireworks/routers/<id>-<mode>: the same model at a price of its own, all in _fireworksRouters. Fast 1.5x,
 *              Ultra-fast 2.5x-4x, US 1.25x-1.5x, Flex half and slower, Spot half of any of these on capacity that can drop
 *              to zero. No fixed multiplier: price each one
 * </lineup> */

/* <upkeep>
 * sources    docs.fireworks.ai/serverless/pricing for prices, input, cached input and output (fireworks.ai/pricing is
 *            training only); a model or mode absent there is priced from app.fireworks.ai/models/fireworks/<id>, whose
 *            embedded JSON has each router's SKUs (usageIdentifier). Shutdowns: the docs changelog, whose notes are revised
 *            later: dates move and models are spared
 * keys       FIREWORKSAI_API_KEY
 * list       GET /inference/v1/models, unpaginated: id, kind, created, context_length and the supports_chat,
 *            supports_image_input and supports_tools flags; no name, description or price. Names and descriptions:
 *            GET /v1/accounts/fireworks/models/<id> (control plane, same key: displayName, description, huggingFaceUrl).
 *            The flags are wrong both ways, noted where the parser and the rows correct them. `created` is a real
 *            per-model date, the pubDate of uncurated ids
 * ids        accounts/fireworks/models/<slug>, the routers above, and the bare 'auto' (kind ROUTER, no context length,
 *            billed at the serving model's rate). 'p' is the decimal point: glm-5p3 = GLM 5.3
 * alive      1 token. Every Spot id 403s below Tier 3 ($500 of credit), our key included: it exists. Serverless ids 404 at times
 *            on cold paths: capacity, not a delisting. Re-probe before removing
 * probe      effort ladders at temperature 0, a few runs per level, by reasoning_content length and the prompt-token template
 *            fingerprint; the rows say which levels collapse
 * remove     an id that the list still returns after its shutdown goes in _fireworksDenyListExact: the control plane's
 *            supportsServerless can still say true
 * followers  no vendor of its own: an OpenAI service on api.fireworks.ai/inference, matched by fireworksAIHeuristic, and
 *            the _openaiCompat bucket of llms.defs.manifest.ts. Rows marked `= <file> '<id>'` follow the creator's file
 * </upkeep> */


export function fireworksAIHeuristic(hostname: string) {
  return hostname.includes('fireworks.ai/');
}


// Every curated model returns a `reasoning_content` field on default settings: no non-reasoning shape here. A short budget
// hides it: the field comes once the trace closes, so a truncated completion has the reasoning inline in `content`
const IF_CHAT_FN_REASON = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning];
const IF_CHAT_FN_VISION_REASON = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning];

// on/off: 'none' turns thinking off (no reasoning_content, the bare answer), and every other accepted level is one tier
const _PS_Thinking: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
] as const;

// The serverless chat models of the 'fireworks' account, with the name, description and price the list lacks (see <upkeep>).
// Uncurated ids render through _prettyModelId and the fromManualMapping '[?]' fallback
const _fireworksModels = llmsDefineManualMappings([
  {
    // the list carries this id and the docs only the bare one; both answer as 'minimax-m4'
    idPrefix: 'accounts/fireworks/models/minimax-m4-1209',
    label: 'MiniMax M4 1209 (Vision)',
    pubDate: '20261203', // = minimax.models.ts 'MiniMax-M4'
    description: 'MiniMax flagship natively multimodal MoE (2.74T params, 66B active) with a 1M-token context, for long-horizon coding and agentic tasks.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    // 'none' hard-off (0 reasoning tokens; MiniMax's own API rejects it); n=8-11/arm: low ~2.5K tokens, high ~4.1K = Default; medium not separable from low, xhigh and max from high
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high'] }],
    benchmark: { cbaElo: 1458 }, // = minimax.models.ts 'MiniMax-M4'
    chatPrice: { input: 0.80, output: 3.10, cache: { read: 0.05 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/minimax-m4',
    label: 'MiniMax M4 (Vision)',
    symLink: 'accounts/fireworks/models/minimax-m4-1209',
  },
  {
    idPrefix: 'accounts/fireworks/models/inkling-2-mini',
    label: 'Inkling 2 Mini (Vision)',
    pubDate: '20261121', // no publisher catalog: OpenRouter listing date (HF repo 2026-11-17)
    description: 'Thinking Machines Lab small open-weights model: a 26B multimodal MoE (3.4B active) that runs its middle layers three times per token, with a 1M-token context.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    // no off: 'none' still reasons, longer than low; n=8/arm: low ~3.7K tokens, medium ~5.8K, high = max ~9K
    parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] }],
    chatPrice: { input: 0.15, output: 0.50, cache: { read: 0.015 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/qwen4-max',
    label: 'Qwen4 Max (Vision)',
    pubDate: '20261116', // = alibaba.models.ts 'qwen4-max'
    description: 'Alibaba flagship of the Qwen4 series: a ~2.7T-parameter sparse MoE with image input and controllable thinking, for coding and complex agentic tasks.',
    contextWindow: 262_144, // 256K on Fireworks - Alibaba's own serving is 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    // 'none' hard-off; low < high < max by trace length (minimal = low, medium = high, xhigh = max). Default may skip thinking
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    chatPrice: { input: 1.50, output: 4.50, cache: { read: 0.075 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/hy4-flash',
    label: 'Hy4 Flash (Vision)',
    pubDate: '20261116', // no publisher catalog: OpenRouter listing date
    description: 'Tencent most cost-efficient Hy4 model: a 220B MoE (~12B active) with image input, for document processing, deep search, slide creation and computer use.',
    contextWindow: 524_288, // 512K
    interfaces: IF_CHAT_FN_VISION_REASON,
    parameterSpecs: _PS_Thinking, // 'none' hard-off; low/high/max = Default
    chatPrice: { input: 0.07, output: 0.281, cache: { read: 0.003 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/inkling-2-small',
    label: 'Inkling 2 Small (Vision)',
    pubDate: '20261109', // = together.models.ts 'thinkingmachines/Inkling-2-Small'
    description: 'Thinking Machines Lab second-generation open-weights model: a 594B multimodal MoE (17B active) for agentic and tool-use applications, with a 1M-token context.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    parameterSpecs: _PS_Thinking, // 'none' hard-off; low/high/max show no tier order
    benchmark: { cbaElo: 1412 }, // lmarena: inkling-2-small
    chatPrice: { input: 0.30, output: 1.00, cache: { read: 0.03 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/glm-5p3-flash',
    label: 'GLM 5.3 Flash (Vision)',
    pubDate: '20260825', // = zai.models.ts 'glm-5.3-flash'
    description: 'First natively-multimodal model of the GLM-5 line: a 320B MoE (18B active) on a new base with hybrid sparse and linear attention, image input, and a 1M-token context.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    // thinking compulsory ('none' 400s); n=6/arm: low ~0.18K chars, high ~0.25K, medium = xhigh = max = Default ~1.7K
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['low', 'high'] }],
    benchmark: { cbaElo: 1474 }, // lmarena: glm-5.3-flash
    chatPrice: { input: 0.15, output: 0.50, cache: { read: 0.03 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/glm-5p3',
    label: 'GLM 5.3',
    pubDate: '20260814', // = zai.models.ts 'glm-5.3'
    description: 'Z.ai flagship, post-trained on the GLM-5.2 base for frontier coding, cybersecurity and long-horizon agentic work, with a 1M-token context.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_REASON, // text-only, like Z.ai's own serving
    // thinking compulsory ('none' -> 400 "thinking-only model"); n=4/arm: low ~0.17K chars, medium = high ~0.25K, xhigh = Default ~5.5K, max ~8.3K
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['low', 'high', 'max'] }],
    benchmark: { cbaElo: 1481 }, // lmarena: glm-5.3-max
    chatPrice: { input: 1.40, output: 4.40, cache: { read: 0.26 } },
  },
  {
    // NOTE: listed with supports_image_input=false, yet reads images (probed) - it shares the qwen3p8-max deployment, so
    // Vision is declared explicitly here. Alibaba's own serving of these weights is text-only.
    idPrefix: 'accounts/fireworks/models/qwen3p8-2p4t-a95b',
    label: 'Qwen3.8 2.4T-A95B (Vision)',
    pubDate: '20260812',
    description: 'Open-weights release of the Qwen3.8 flagship: 2.4T sparse MoE with ~95B active parameters, built for multi-day coding runs and self-improving research.',
    contextWindow: 262_144, // 256K - the native window; Alibaba's own serving extends it to 1M, Fireworks does not
    interfaces: IF_CHAT_FN_VISION_REASON,
    // unlike Alibaba's own serving, 'none' works (drops the thinking template); low ~0.9K chars, medium ~1.5K, high = xhigh = max = Default ~7K -> Off/Low/High
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high'] }],
    chatPrice: { input: 2.00, output: 6.00, cache: { read: 0.25 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b',
    label: 'NVIDIA Nemotron 3.5 Lightning 30B A3B',
    pubDate: '20260811',
    description: 'NVIDIA hybrid Mamba-Transformer MoE (30B params, 3B active) with a multi-token prediction head, for low-latency agentic serving at long context.',
    contextWindow: 262_144, // 256K
    interfaces: IF_CHAT_FN_REASON,
    parameterSpecs: _PS_Thinking,
    benchmark: { cbaElo: 1348 }, // lmarena: nvidia-nemotron-3.5-lightning-30b-a3b-nvfp4
    chatPrice: { input: 0.05, output: 0.20, cache: { read: 0.01 } },
    hidden: true, // for a serverless shutdown since cancelled (docs changelog)
  },
  {
    idPrefix: 'accounts/fireworks/models/deepseek-v4p1-flash-1214',
    label: 'DeepSeek V4.1 Flash 1214 (Vision)',
    pubDate: '20261214',
    description: 'Post-training update of DeepSeek V4.1 Flash (552B multimodal MoE, 1M-token context): parallel tool calls for faster agentic tasks and stronger computer use.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON, // image input probed
    // one arm each: 'none' hard-off (0 reasoning tokens), 'high' reasons - family ladder kept
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    benchmark: { cbaElo: 1474 }, // lmarena: deepseek-v4.1-flash-20260910-max, off the latest board; no 1214 row
    chatPrice: { input: 0.15, output: 0.60, cache: { read: 0.003 } }, // half the -1017 card
  },
  {
    idPrefix: 'accounts/fireworks/models/deepseek-v4p1-flash-1017',
    label: 'DeepSeek V4.1 Flash 1017 (Vision)',
    pubDate: '20261017', // upstream HF release
    description: 'Post-training update of DeepSeek V4.1 Flash (552B multimodal MoE, 1M-token context): stronger reasoning, coding, agentic and visual results with shorter outputs.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON, // image input (OCR) and tool calls probed
    // n=2/arm: 'none' hard-off (0 reasoning tokens); low/high/max accepted, gaps within noise on its short traces - family ladder kept
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    benchmark: { cbaElo: 1474 }, // lmarena: deepseek-v4.1-flash-20260910-max, off the latest board; no 1017 row
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } }, // same card as deepseek-v4p1-flash
    hidden: true, // superseded by -1214, at half the price
  },
  {
    idPrefix: 'accounts/fireworks/models/deepseek-v4p1-flash',
    label: 'DeepSeek V4.1 Flash (Vision)',
    pubDate: '20260910', // V4.1-Flash GA
    description: 'DeepSeek multimodal MoE (552B, 8B active on input) with native image input and a 1M-token context; ahead of V4 Pro on agentic benchmarks at a fraction of the price.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON, // image input probed
    // one arm each: 'none' hard-off (0 reasoning tokens); low/high/max accepted - tiers per the native docs, not re-measured here
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.006 } },
    hidden: true, // superseded by -1214, at half the price; still served on the 0910 weights (control-plane HF URL unchanged, changelog: "not affected")
  },
  {
    idPrefix: 'accounts/fireworks/models/ember-1',
    label: 'Ember-1 (Vision)',
    pubDate: '20260922', // Fireworks control-plane createTime (Fireworks' own model, no upstream release)
    description: 'Fireworks reasoning model built on Kimi K3: ~40% fewer reasoning tokens at comparable quality, with image input and a 1M-token context.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    parameterSpecs: _PS_Thinking,
    chatPrice: { input: 3.00, output: 15.00, cache: { read: 0.30 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/kimi-k3p1-pro',
    label: 'Kimi K3.1 Pro (Vision)',
    pubDate: '20261023', // = moonshot.models.ts 'kimi-k3.1-pro'
    description: 'Moonshot AI flagship post-trained from Kimi K3 with large-scale joint RL: 2.8T MoE (104B active) with native image input and a 1M-token context, for coding and agentic work.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    // 'none' hard-off (0 reasoning tokens); n=2/arm: low ~0.17K tokens, high ~0.44K, max = Default ~1.6K; medium not separable from high
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    benchmark: { cbaElo: 1484 }, // lmarena: kimi-k3.1-pro-max
    chatPrice: { input: 2.00, output: 10.00, cache: { read: 0.20 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/kimi-k3',
    label: 'Kimi K3 (Vision)',
    pubDate: '20260716', // = moonshot.models.ts 'kimi-k3'
    description: 'Moonshot AI 2.8T-parameter flagship on Kimi Delta Attention, with native visual understanding and a 1M-token context for long-horizon coding and reasoning.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    parameterSpecs: _PS_Thinking,
    benchmark: { cbaElo: 1488 }, // lmarena: kimi-k3-max
    chatPrice: { input: 3.00, output: 15.00, cache: { read: 0.30 } },
  },
  {
    // reads images (probed). Same deployment as qwen3p8-2p4t-a95b (same HF repo, price, ladder)
    idPrefix: 'accounts/fireworks/models/qwen3p8-max',
    label: 'Qwen3.8 Max (Vision)',
    pubDate: '20260719',
    description: 'Alibaba flagship Qwen3.8 tier, available outside Alibaba infrastructure through Fireworks AI.',
    contextWindow: null, // not published by Fireworks
    interfaces: IF_CHAT_FN_VISION_REASON,
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high'] }],
    benchmark: { cbaElo: 1484 }, // lmarena: qwen3.8-max
    chatPrice: { input: 2.00, output: 6.00, cache: { read: 0.25 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/muse-spark-open',
    label: 'Muse Spark Open (Vision)',
    pubDate: '20261015', // = metaai.models.ts 'muse-spark-open'
    description: 'Meta open-weights reasoning model for coding and agentic workflows: an 816B sparse MoE (42B active) with tool calling, native image understanding and a 1M-token context.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    // thinking compulsory ('none' 400s "disabling thinking ... is not supported"); n=3/arm: low ~0.6K tokens, medium ~0.8K, high = xhigh = max = Default ~1.3K
    parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] }],
    chatPrice: { input: 1.25, output: 4.25, cache: { read: 0.15 } }, // US-only capacity, the 50% US premium waived
  },
  {
    idPrefix: 'accounts/fireworks/models/minimax-m3p1-flash',
    label: 'MiniMax M3.1 Flash (Vision)',
    pubDate: '20261019', // = minimax.models.ts 'MiniMax-M3.1-Flash'
    description: 'MiniMax natively multimodal MoE (~428B params, ~23B active) with a 1M-token context, built for agentic reasoning, tool use, coding and long-context work.',
    contextWindow: 1_048_576, // 1M
    interfaces: IF_CHAT_FN_VISION_REASON,
    // 'none' hard-off (0 reasoning tokens; MiniMax's own API rejects it); n=3/arm: low ~135 tokens, medium ~170, high = xhigh ~290, max = Default ~0.5-0.9K
    parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['none', 'low', 'medium', 'high', 'max'] }],
    chatPrice: { input: 0.15, output: 0.60, cache: { read: 0.015 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/minimax-m3',
    label: 'MiniMax M3',
    pubDate: '20260601', // = minimax.models.ts 'MiniMax-M3'
    description: 'MiniMax 428B MoE (23B active) with Sparse Attention for efficient long context, tuned for long-horizon agentic coding and cowork.',
    contextWindow: 512_000, // 500K
    interfaces: IF_CHAT_FN_REASON, // native multimodal upstream, but Fireworks serves it text-only (supports_image_input=false)
    parameterSpecs: _PS_Thinking, // 'adaptive' is also accepted here (Fireworks: "only supported by MiniMax M3"), but it is not an llmVndMiscEffort value
    benchmark: { cbaElo: 1432 }, // lmarena: minimax-m3
    chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.06 } },
  },
  {
    idPrefix: 'accounts/fireworks/models/nemotron-3-ultra-nvfp4',
    label: 'NVIDIA Nemotron 3 Ultra NVFP4',
    pubDate: '20260604', // = nvidianim.models.ts 'nvidia/nemotron-3-ultra-550b-a55b' (NVIDIA HF card: 'Release Date: 06/04/2026 via Hugging Face')
    description: 'NVIDIA frontier-scale hybrid LatentMoE (550B params, 55B active) interleaving Mamba-2 and MoE layers, for multi-step agents and long-context reasoning.',
    contextWindow: 262_144, // 256K
    interfaces: IF_CHAT_FN_REASON,
    parameterSpecs: _PS_Thinking,
    benchmark: { cbaElo: 1427 }, // lmarena: nvidia-nemotron-3-ultra-550b-a55b-nvfp4
    chatPrice: { input: 0.60, output: 2.40, cache: { read: 0.12 } },
    hidden: true, // for a serverless shutdown since cancelled (docs changelog)
  },
  {
    // Nexus Auto (listed kind 'ROUTER'): each user turn goes to the open model predicted to handle it at the
    // lowest cost (closed models only with an x-anthropic-api-key / x-openai-api-key header, which we do not send); the response
    // 'model' names the server. Billed at the serving model's rate, hence no chatPrice. No effort spec: 'none' is not honored.
    idPrefix: 'auto',
    label: 'Nexus Auto (Vision)',
    description: 'Fireworks router that picks, for each user turn, the open model predicted to handle it well at the lowest cost, billed at that model\'s rate.',
    contextWindow: null, // not listed - depends on the serving model
    interfaces: IF_CHAT_FN_VISION_REASON,
  },
]);

// What each serving mode is, next to its model: the label suffix and the description
const _routerModes = {
  'Fast': 'same model and quality, lower latency, higher per-token price.',
  'Ultra-fast': 'same model and quality at 3-6x generation speed, higher per-token price.',
  'Flex': 'same model at a lower price and slower speeds.',
  'US': 'same model on US infrastructure only, higher per-token price.',
  'Spot': 'same model at half the price, on best-effort capacity that can drop to zero. Needs a Tier 3 account.',
  'US Spot': 'same model on US infrastructure only, at half the US price, on best-effort capacity that can drop to zero. Needs a Tier 3 account.',
  'Flex Spot': 'same model at half the Flex price, on best-effort capacity that can drop to zero. Needs a Tier 3 account.',
} as const;

type _RouterDef = { idPrefix: string, model: typeof _fireworksModels[number]['idPrefix'], mode: keyof typeof _routerModes, chatPrice: NonNullable<ModelDescriptionSchema['chatPrice']> };

// Serving modes with an id and a price of their own. The rest is the model's, `hidden` included; the effort ladder was equal wherever probed
const _fireworksRouters = llmsDefineModels<_RouterDef>()([
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-fast', model: 'accounts/fireworks/models/glm-5p3', mode: 'Fast', chatPrice: { input: 2.10, output: 6.60, cache: { read: 0.39 } } },
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-flex', model: 'accounts/fireworks/models/glm-5p3', mode: 'Flex', chatPrice: { input: 0.70, output: 2.20, cache: { read: 0.13 } } },
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-spot', model: 'accounts/fireworks/models/glm-5p3', mode: 'Spot', chatPrice: { input: 0.70, output: 2.20, cache: { read: 0.13 } } },
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-us-spot', model: 'accounts/fireworks/models/glm-5p3', mode: 'US Spot', chatPrice: { input: 1.05, output: 3.30, cache: { read: 0.195 } } },
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-flex-spot', model: 'accounts/fireworks/models/glm-5p3', mode: 'Flex Spot', chatPrice: { input: 0.35, output: 1.10, cache: { read: 0.065 } } },
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-flash-ultrafast', model: 'accounts/fireworks/models/glm-5p3-flash', mode: 'Ultra-fast', chatPrice: { input: 0.375, output: 1.25, cache: { read: 0.075 } } }, // model page only
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-flash-flex', model: 'accounts/fireworks/models/glm-5p3-flash', mode: 'Flex', chatPrice: { input: 0.075, output: 0.25, cache: { read: 0.015 } } },
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-flash-spot', model: 'accounts/fireworks/models/glm-5p3-flash', mode: 'Spot', chatPrice: { input: 0.075, output: 0.25, cache: { read: 0.015 } } },
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-flash-us-spot', model: 'accounts/fireworks/models/glm-5p3-flash', mode: 'US Spot', chatPrice: { input: 0.1125, output: 0.375, cache: { read: 0.0225 } } },
  { idPrefix: 'accounts/fireworks/routers/glm-5p3-flash-flex-spot', model: 'accounts/fireworks/models/glm-5p3-flash', mode: 'Flex Spot', chatPrice: { input: 0.0375, output: 0.125, cache: { read: 0.0075 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1214', mode: 'Ultra-fast', chatPrice: { input: 0.375, output: 1.50, cache: { read: 0.0075 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-flex', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1214', mode: 'Flex', chatPrice: { input: 0.075, output: 0.60, cache: { read: 0 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-us', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1214', mode: 'US', chatPrice: { input: 0.1875, output: 0.75, cache: { read: 0.00375 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-spot', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1214', mode: 'Spot', chatPrice: { input: 0.075, output: 0.30, cache: { read: 0.0015 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-us-spot', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1214', mode: 'US Spot', chatPrice: { input: 0.09375, output: 0.375, cache: { read: 0.001875 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-flex-spot', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1214', mode: 'Flex Spot', chatPrice: { input: 0.0375, output: 0.30, cache: { read: 0 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1017-ultrafast', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1017', mode: 'Ultra-fast', chatPrice: { input: 1.20, output: 4.80, cache: { read: 0.024 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1017', mode: 'Flex', chatPrice: { input: 0.15, output: 0.60, cache: { read: 0.003 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1017-spot', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1017', mode: 'Spot', chatPrice: { input: 0.15, output: 0.60, cache: { read: 0.003 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1017-us-spot', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1017', mode: 'US Spot', chatPrice: { input: 0.225, output: 0.90, cache: { read: 0.0045 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex-spot', model: 'accounts/fireworks/models/deepseek-v4p1-flash-1017', mode: 'Flex Spot', chatPrice: { input: 0.075, output: 0.30, cache: { read: 0.0015 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-spot', model: 'accounts/fireworks/models/deepseek-v4p1-flash', mode: 'Spot', chatPrice: { input: 0.15, output: 0.60, cache: { read: 0.003 } } },
  { idPrefix: 'accounts/fireworks/routers/deepseek-v4p1-flash-us-spot', model: 'accounts/fireworks/models/deepseek-v4p1-flash', mode: 'US Spot', chatPrice: { input: 0.225, output: 0.90, cache: { read: 0.0045 } } },
  { idPrefix: 'accounts/fireworks/routers/kimi-k3p1-pro-ultrafast', model: 'accounts/fireworks/models/kimi-k3p1-pro', mode: 'Ultra-fast', chatPrice: { input: 5.00, output: 25.00, cache: { read: 0.50 } } },
  { idPrefix: 'accounts/fireworks/routers/kimi-k3p1-pro-spot', model: 'accounts/fireworks/models/kimi-k3p1-pro', mode: 'Spot', chatPrice: { input: 1.00, output: 5.00, cache: { read: 0.10 } } },
  { idPrefix: 'accounts/fireworks/routers/kimi-k3p1-pro-us-spot', model: 'accounts/fireworks/models/kimi-k3p1-pro', mode: 'US Spot', chatPrice: { input: 1.25, output: 6.25, cache: { read: 0.125 } } },
  { idPrefix: 'accounts/fireworks/routers/kimi-k3-fast', model: 'accounts/fireworks/models/kimi-k3', mode: 'Fast', chatPrice: { input: 4.50, output: 22.50, cache: { read: 0.45 } } },
  { idPrefix: 'accounts/fireworks/routers/kimi-k3-spot', model: 'accounts/fireworks/models/kimi-k3', mode: 'Spot', chatPrice: { input: 1.50, output: 7.50, cache: { read: 0.15 } } },
  { idPrefix: 'accounts/fireworks/routers/kimi-k3-us-spot', model: 'accounts/fireworks/models/kimi-k3', mode: 'US Spot', chatPrice: { input: 2.25, output: 11.25, cache: { read: 0.225 } } },
  { idPrefix: 'accounts/fireworks/routers/ember-1-spot', model: 'accounts/fireworks/models/ember-1', mode: 'Spot', chatPrice: { input: 1.50, output: 7.50, cache: { read: 0.15 } } },
  { idPrefix: 'accounts/fireworks/routers/qwen4-max-spot', model: 'accounts/fireworks/models/qwen4-max', mode: 'Spot', chatPrice: { input: 0.75, output: 2.25, cache: { read: 0.0375 } } },
  { idPrefix: 'accounts/fireworks/routers/muse-spark-open-spot', model: 'accounts/fireworks/models/muse-spark-open', mode: 'Spot', chatPrice: { input: 0.625, output: 2.125, cache: { read: 0.075 } } },
  { idPrefix: 'accounts/fireworks/routers/inkling-2-mini-spot', model: 'accounts/fireworks/models/inkling-2-mini', mode: 'Spot', chatPrice: { input: 0.075, output: 0.25, cache: { read: 0.0075 } } },
  { idPrefix: 'accounts/fireworks/routers/hy4-flash-spot', model: 'accounts/fireworks/models/hy4-flash', mode: 'Spot', chatPrice: { input: 0.035, output: 0.1405, cache: { read: 0.0015 } } },
  { idPrefix: 'accounts/fireworks/routers/nemotron-3-ultra-nvfp4-spot', model: 'accounts/fireworks/models/nemotron-3-ultra-nvfp4', mode: 'Spot', chatPrice: { input: 0.30, output: 1.20, cache: { read: 0.06 } } },
  { idPrefix: 'accounts/fireworks/routers/nemotron-lightning-3p5-30b-a3b-spot', model: 'accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b', mode: 'Spot', chatPrice: { input: 0.025, output: 0.10, cache: { read: 0.005 } } },
]);

function _routerToKnownModel({ idPrefix, model, mode, chatPrice }: _RouterDef): KnownModel {
  const base = _fireworksModels.find((m): m is typeof m & KnownModel => m.idPrefix === model && !('symLink' in m))!;
  const [name, vision] = base.label.split(' (Vision)');
  return {
    idPrefix,
    label: `${name} ${mode}${vision === undefined ? '' : ' (Vision)'}`,
    pubDate: base.pubDate,
    description: `${mode} serving path for ${name}: ${_routerModes[mode]}`,
    contextWindow: base.contextWindow,
    interfaces: base.interfaces,
    parameterSpecs: base.parameterSpecs,
    chatPrice,
    hidden: base.hidden,
  };
}

const _fireworksKnownModels: ManualMappings = [..._fireworksModels, ..._fireworksRouters.map(_routerToKnownModel)];

const _fireworksDenyListContains: string[] = [];

// Exact ids that /inference/v1/models still returns although serving is gone (generation 404s, absent from the docs pricing table),
// or that still serve but are not offered (legacy aliases, retired models behind an old router).
const _fireworksDenyListExact: string[] = [
  'accounts/fireworks/models/glm-5p2', // decommissioned 2026-09-25 (docs changelog); control plane still says supportsServerless=true
  'accounts/fireworks/routers/glm-5p2-fast',
  'accounts/fireworks/models/gpt-oss-120b', // decommissioned 2026-11-20 (docs changelog); control plane supportsServerless=false
  'accounts/fireworks/models/inkling', // decommissioned 2026-11-20 (docs changelog; replacement: Muse Spark Open); control plane supportsServerless=false
  'accounts/fireworks/routers/spot-deepseek-v4-flash', // serves the retired DeepSeek V4 Flash (decommissioned 2026-09-25); absent from the Spot docs table
  'firerouter/auto', // legacy FireRouter alias of 'auto' (docs: use 'auto')
];


// A label from the id: known acronyms and creators cased explicitly, version and size tokens (v4, 5.2, 120b) uppercased,
// the rest Title-cased
const _FW_ACRONYMS = new Set(['glm', 'gpt', 'oss', 'ai', 'llm', 'moe', 'vl', 'hf']);
const _FW_WORDCASE: Record<string, string> = { deepseek: 'DeepSeek', kimi: 'Kimi', qwen: 'Qwen', llama: 'Llama', mixtral: 'Mixtral', mistral: 'Mistral' };

function _prettyFireworksPiece(piece: string): string {
  const lower = piece.toLowerCase();
  if (_FW_WORDCASE[lower]) return _FW_WORDCASE[lower];
  if (_FW_ACRONYMS.has(lower)) return piece.toUpperCase();
  // known word glued to its version, with no separator to split on: 'qwen3.7' -> 'Qwen3.7' (not 'QWEN3.7')
  const glued = /^([a-z]+)([\d.]+[a-z]*)$/.exec(lower);
  if (glued && (_FW_WORDCASE[glued[1]] || _FW_ACRONYMS.has(glued[1])))
    return (_FW_WORDCASE[glued[1]] || glued[1].toUpperCase()) + glued[2].toUpperCase();
  if (/\d/.test(piece)) return piece.toUpperCase(); // versions/sizes: v4 -> V4, 120b -> 120B, 5.2 stays 5.2
  return serverCapitalizeFirstLetter(piece);
}

function _prettyModelId(id: string, isVision: boolean): string {
  // example: "accounts/fireworks/models/llama-v3p1-405b-instruct" => "Fireworks · Llama V3.1 405B"
  let prettyName = id
    .replace(/^accounts\//, '') // remove the leading "accounts/" if present
    .replace(/\/(models|routers)\//, ' · ') // turn the next "/models/" (or "/routers/", the fast/turbo serving tiers) into " · "
    .replace(/(\d)p(\d)/g, '$1.$2') // Fireworks slug convention: 'p' between digits is a decimal point (5p2 -> 5.2)
    .replaceAll(/[_-]/g, ' ') // replace underscores or dashes with spaces
    .split(' ')
    .filter(piece => piece !== 'instruct')
    .map(_prettyFireworksPiece)
    .join(' ')
    .replaceAll('/', ' · ') // replace any additional slash with " · "
    .replace('Fireworks · ', '') // remove any stray prefix - we don't need it here
    .trim();
  // add "Vision" to the name if it's a vision model
  if (isVision && !id.includes('-vision'))
    prettyName += ' Vision';
  prettyName = prettyName.replace(' Vision', ' (Vision)');
  return prettyName;
}


// Description of uncurated models, by kind, rather than the raw enum ("fireworks `HF_BASE_MODEL` type.")
function _fireworksGenericDescription(kind: string | undefined): string {
  switch (kind) {
    case 'HF_BASE_MODEL': return 'Open-weights model served on Fireworks AI.';
    case 'HF_PEFT_ADDON': return 'Fine-tuned adapter served on Fireworks AI.';
    case 'FLUMINA_BASE_MODEL': return 'Image model served on Fireworks AI.';
    default: return 'Model served on Fireworks AI.';
  }
}


export function fireworksAIModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  return wireFireworksAIListOutputSchema
    .parse(wireModels)

    .filter((model) => {
      // filter-out non-llms - curated ids pass: kimi-k3p1-pro, muse-spark-open, qwen4-max and inkling-2-small, and their routers, are listed supports_chat=false,
      // yet serve chat completions (rune, also supports_chat=false, truly does not: 400 "This model only serves /v1/systemone.")
      if (model.supports_chat === false && !_fireworksKnownModels.some(known => known.idPrefix === model.id))
        return false;

      // embedding/reranker models are listed with supports_chat=true (qwen3-embedding-8b, qwen3-reranker-8b): 'kind' is the reliable signal
      if (model.kind === 'EMBEDDING_MODEL')
        return false;

      if (_fireworksDenyListExact.includes(model.id))
        return false;

      return !_fireworksDenyListContains.some(contains => model.id.includes(contains));
    })

    .map((model): ModelDescriptionSchema => {

      // heuristics
      const label = _prettyModelId(model.id, !!model.supports_image_input);
      const description = _fireworksGenericDescription(model.kind);
      const contextWindow = model.context_length || null;
      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (model.supports_image_input)
        interfaces.push(LLM_IF_OAI_Vision);
      if (model.supports_tools)
        interfaces.push(LLM_IF_OAI_Fn);

      const md = fromManualMapping(_fireworksKnownModels, model.id, model.created, undefined, {
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        interfaces,
        hidden: false,
      });

      // no curated pubDate: `created`, a real per-model date, at day precision
      if (md.pubDate === undefined && md.created)
        md.pubDate = formatPubDate(md.created);

      return md;
    })

    .sort((a: ModelDescriptionSchema, b: ModelDescriptionSchema): number => {
      if (a.created !== b.created)
        return (b.created || 0) - (a.created || 0);
      return a.id.localeCompare(b.id);
    });
}
