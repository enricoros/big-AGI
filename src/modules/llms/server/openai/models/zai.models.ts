import { LLM_IF_HOTFIX_StripImages, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters';

import type { ModelDescriptionSchema, OrtVendorLookupResult } from '../../llm.server.types';

import { KnownModel, llmsDefineModels, fromManualMapping } from '../../models.mappings';

/* <lineup>
 * Flagship    4.5 -> 4.6 -> 4.7 -> 5 -> 5.1 -> 5.2 -> 5.3 -> 5.4
 * Small       4.5 Air -> 4.7 FlashX -> 5.3 FlashX      the Flash weights on faster serving, paid
 * Flash       4.5 Flash -> 4.7 Flash, free and one request at a time -> 5.3 Flash, paid
 * Vision      4.5V -> 4.6V, 4.6V FlashX, 4.6V Flash (free) -> 5V Turbo; GLM-5.4 and the 5.3 Flash family read images too
 * Other       4.5 X and AirX, 5 Turbo, 5.3 FlashX Legal, GLM-4 32B, AutoGLM Phone
 * Gone        GLM-OCR, which answers on /layout_parsing only: every chat request is a 400, code 1214
 *
 * GLM-5.4     the first Loop Transformer: 28 layers of the GLM-5 base, run twice. Reads images; the docs add video and
 *             files. Thinks always, by level low|high|max. Unset reasons less than 'max', which the docs call the default
 * GLM-5.3     thinks always, by level low|high|max, unset is 'max': 'disabled' is a 400, code 1210. 753B, own license
 * 5.3 Flash   a new 320B MoE base, 18B active, MIT; reads images. FlashX is its ~200 tokens/s serving, off the Coding
 *             Plan; Legal is FlashX after legal training. Levels as GLM-5.3
 * GLM-5.2     the first with 1M context and levels, the last that can stop thinking: 'none' is off, 'high' the reduced
 *             tier, 'max' and unset the deep one
 * As 5.2      api.z.ai answers glm-5.1, glm-5, glm-5-turbo, glm-4.6, glm-4.5 and glm-4.5-x with the model behind glm-5.2:
 *             the same replies and output range on all six, its levels on 5.1, 5 and 4.5, a prompt past the listed
 *             context on 5.1 and 4.5, its prompt cache on 5.1. Their list prices differ. Other hosts serve the originals
 * GLM-4.7     its own weights, with the levels of 5.2; a bogus level passes as unset
 * No levels   4.7 FlashX, 5V Turbo, 4.6V, 4.5V and 4.5 Air ignore reasoning_effort: thinking is on or off
 * 4.5 Air     AirX, 4.5 Flash and the undocumented glm-4-plus reply as it
 * JSON        json_schema is honored by 5.4, 5.3 and 5.3 Flash; 5.2, 5.1 and 4.7 ignore it and take json_object
 * Text models an image part is a 400, code 1210
 * </lineup> */

/* <upkeep>
 * sources    docs.z.ai, raw .md on every page: llms.txt for the index, openapi.json for the model enum, the effort enum and
 *            the ranges, guides/overview/pricing.md for rates, guides/overview/overview.md for context windows,
 *            guides/overview/migrate-to-glm-new.md for the upgrade advice. release-notes/new-released.md lags by months
 * keys       ZAI_API_KEY, pay-as-you-go. The Coding Plan has its own keys and host, api.z.ai/api/coding/paas
 * list       /models gives bare {id, created, owned_by} for the documented text models: no free, vision or undocumented
 *            ids. This table is the catalog, and the list only adds arrivals. An id can be listed before its API opens
 * alive      1 token on /chat/completions. 400 code 1211 is an unknown id; 403 code 1220 (no permission), 429 codes 1113
 *            (no balance), 1302 and 1305 (rate and load, on the free models) mean that the model exists
 * weights    `model` in a reply echoes the request. With thinking 'disabled' and temperature 0, ids on the same weights
 *            reply with the same text, and the second one reports cached_tokens on a long shared prompt. With thinking
 *            on, no id repeats itself at temperature 0
 * probe      unknown fields and an out-of-range temperature pass, so acceptance means little. Levels: a bogus one as the
 *            control, then reasoning tokens on a hard prompt, under a max_tokens that 'max' reaches. An over-large
 *            max_tokens 400s with the range of the id; an over-long prompt 400s, code 1261, without it. Test vision with a
 *            color. tool_choice 'required' and a named function hold on 5.3 only: 5.4, 5.3 Flash, 5.2, 5.1 and 4.7 take
 *            them and may answer in text
 * remove     off the docs and off the list is not dead: 5 Turbo, 5V Turbo and the 4.5 tiers answer
 * followers  OpenRouter (llmOrtZaiLookup); Auto picks, where codeApply forces a tool call; the zai dialect in
 *            openai.chatCompletions.ts (thinking, effort, clear_thinking, reasoning_content sent back) and 'network_error'
 *            in openai.parser.ts; names (dMessageUtils.tsx)
 * </upkeep> */

export type LlmsZAIModelId = typeof _knownZAIModels[number]['idPrefix'];


// text models 400 on an image part: stripped
const _IF_Chat = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_HOTFIX_StripImages];
const _IF_Reasoning = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_HOTFIX_StripImages];
const _IF_Vision_Reasoning = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning];

// 'none' goes out as thinking 'disabled', a level as thinking 'enabled' with reasoning_effort (openai.chatCompletions.ts)
const _PS_Reasoning: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] },
] as const;
const _PS_Reasoning_Levels: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['none', 'high', 'max'] },
] as const;
const _PS_Reasoning_Compulsory: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndMiscEffort', enumValues: ['low', 'high', 'max'] },
] as const;


type _ZaiModelDef = KnownModel & { pubDate: string };

// Table order is the display order, and an id off the table is described by its longest idPrefix.
// The 200K rows carry the docs' 204800; the weights say 202752.
// `benchmark` is LMArena text, the board's row at the highest effort where it has one
const _knownZAIModels = llmsDefineModels<_ZaiModelDef>()([

  /// 1M context, thinking always on

  {
    idPrefix: 'glm-5.4',
    label: 'GLM-5.4 (1M)',
    pubDate: '20261123',
    description: 'Z.ai flagship and first Loop Transformer, reusing GLM-5 base layers across two passes for deeper reasoning. Generalized coding with image inputs. Thinking always on, with low/high/max effort. 1M context, 128K output.',
    contextWindow: 1048576,
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Compulsory,
    chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.26 } },
    benchmark: { cbaElo: 1481 + 2 },
  },
  {
    idPrefix: 'glm-5.3',
    label: 'GLM-5.3 (1M)',
    pubDate: '20260814',
    description: 'Z.ai 1M-context flagship, post-trained on the GLM-5.2 base for coding, cybersecurity and agentic work. Thinking always on, with low/high/max effort. 1M context, 128K output.',
    contextWindow: 1048576,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Compulsory,
    chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.26 } },
    benchmark: { cbaElo: 1481 }, // glm-5.3-max
  },
  {
    idPrefix: 'glm-5.3-flash',
    label: 'GLM-5.3 Flash (1M)',
    pubDate: '20260825',
    description: 'Multimodal Flash on a new 320B MoE base (18B activated, hybrid sparse+linear attention). Image inputs, thinking always on with low/high/max effort. 1M context, 128K output.',
    contextWindow: 1048576,
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Compulsory,
    chatPrice: { input: 0.15, output: 0.5, cache: { read: 0.03 } },
    benchmark: { cbaElo: 1474 },
  },
  {
    idPrefix: 'glm-5.3-flashx',
    label: 'GLM-5.3 FlashX (1M)',
    pubDate: '20260918', // OpenRouter's listing date: off the release notes
    description: 'Fast GLM-5.3 Flash variant served at ~200 tokens/s. Image inputs, thinking always on with low/high/max effort. 1M context, 128K output.',
    contextWindow: 1048576,
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Compulsory,
    chatPrice: { input: 0.37, output: 1.25, cache: { read: 0.075 } },
  },
  {
    idPrefix: 'glm-5.3-flashx-legal',
    label: 'GLM-5.3 FlashX Legal (1M)',
    pubDate: '20261102', // `created` in /models: off the release notes
    description: 'Legal-domain GLM-5.3 FlashX for legal research, contract review and legal drafting. Image inputs, thinking always on with low/high/max effort. 1M context, 128K output.',
    contextWindow: 1048576,
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Compulsory,
    chatPrice: { input: 0.37, output: 1.25, cache: { read: 0.075 } },
    hidden: true, // domain specialist
  },


  /// GLM-5.2

  {
    idPrefix: 'glm-5.2',
    label: 'GLM-5.2 (1M)',
    pubDate: '20260616',
    description: 'Z.ai 1M-context flagship (744B MoE, 40B activated). Agentic coding, thinking off or at high/max effort. 1M context, 128K output.',
    contextWindow: 1048576,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Levels,
    chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.26 } },
    benchmark: { cbaElo: 1475 }, // glm-5.2-max
  },


  /// GLM-5 generation, 200K

  {
    idPrefix: 'glm-5.1',
    label: 'GLM-5.1',
    pubDate: '20260407',
    description: 'Z.ai now serves this id with the GLM-5.2 model and its thinking levels. Listed as the GLM-5 post-training upgrade, with 200K context.',
    contextWindow: 204800,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Levels,
    chatPrice: { input: 1.4, output: 4.4, cache: { read: 0.26 } },
    benchmark: { cbaElo: 1465 },
    hidden: true, // <lineup> As 5.2
  },
  {
    idPrefix: 'glm-5',
    label: 'GLM-5',
    pubDate: '20260211',
    description: 'Z.ai now serves this id with the GLM-5.2 model and its thinking levels. Listed as the GLM-5 foundation model (744B MoE, 40B activated), with 200K context.',
    contextWindow: 204800,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Levels,
    chatPrice: { input: 1, output: 3.2, cache: { read: 0.2 } },
    benchmark: { cbaElo: 1458 },
    hidden: true, // <lineup> As 5.2
  },
  {
    idPrefix: 'glm-5-turbo',
    label: 'GLM-5 Turbo',
    pubDate: '20260315',
    description: 'Z.ai now serves this id with the GLM-5.2 model and its thinking levels. Was the speed-optimized GLM-5 for agent workflows; off the docs.',
    contextWindow: 204800,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Levels,
    chatPrice: { input: 1.2, output: 4, cache: { read: 0.24 } }, // off the rate card: the OpenRouter price
    hidden: true, // <lineup> As 5.2
  },
  {
    idPrefix: 'glm-5v-turbo',
    label: 'GLM-5V Turbo',
    pubDate: '20260401',
    description: 'First multimodal GLM-5 model. Vision-based coding agent with image/video/file inputs. 200K context, 128K output, thinking mode.',
    contextWindow: 204800,
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 1.2, output: 4, cache: { read: 0.24 } },
    benchmark: { cbaElo: 1433 },
  },


  /// GLM-4.7

  {
    idPrefix: 'glm-4.7',
    label: 'GLM-4.7',
    pubDate: '20251222',
    description: 'GLM-4.7 with 200K context, 128K output. Thinking on by default, off or at high/max effort.',
    contextWindow: 204800,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Levels,
    chatPrice: { input: 0.6, output: 2.2, cache: { read: 0.11 } },
    benchmark: { cbaElo: 1442 },
  },
  {
    idPrefix: 'glm-4.7-flash',
    label: 'GLM-4.7 Flash (Free)',
    pubDate: '20260119',
    description: 'Free GLM-4.7 variant. Same model as FlashX but with limited concurrency (1 concurrent request) and lower priority.',
    contextWindow: 204800,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 'free', output: 'free' },
    benchmark: { cbaElo: 1365 },
  },
  {
    idPrefix: 'glm-4.7-flashx',
    label: 'GLM-4.7 FlashX',
    pubDate: '20260119',
    description: 'Fast GLM-4.7 variant with priority routing and higher concurrency. Same model as Flash, better infrastructure.',
    contextWindow: 204800,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 0.07, output: 0.4, cache: { read: 0.01 } },
  },


  /// GLM-4.6

  {
    idPrefix: 'glm-4.6v-flashx',
    label: 'GLM-4.6 V FlashX',
    pubDate: '20251208',
    description: 'Fast vision GLM-4.6 with priority routing and higher concurrency. Image/video/file inputs, 32K output.',
    contextWindow: 131072,
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 32768,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 0.04, output: 0.4, cache: { read: 0.004 } },
    hidden: true,
  },
  {
    idPrefix: 'glm-4.6v-flash',
    label: 'GLM-4.6 V Flash (Free)',
    pubDate: '20251208',
    description: 'Free vision GLM-4.6. Same model as FlashX but with limited concurrency (1 concurrent request). Image/video/file inputs, 32K output.',
    contextWindow: 131072,
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 32768,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 'free', output: 'free' },
  },
  {
    idPrefix: 'glm-4.6v',
    label: 'GLM-4.6 V',
    pubDate: '20251208',
    description: 'Vision-enabled GLM-4.6 model. Supports image/video/file inputs, 32K output, hybrid thinking.',
    contextWindow: 131072,
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 32768,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 0.3, output: 0.9, cache: { read: 0.05 } },
    benchmark: { cbaElo: 1378 },
  },
  {
    idPrefix: 'glm-4.6',
    label: 'GLM-4.6',
    pubDate: '20250930',
    description: 'Z.ai now serves this id with the GLM-5.2 model and its thinking levels. Listed with 200K context, 128K output.',
    contextWindow: 204800,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Levels,
    chatPrice: { input: 0.6, output: 2.2, cache: { read: 0.11 } },
    benchmark: { cbaElo: 1424 },
    hidden: true, // <lineup> As 5.2
  },


  /// Specialist, no thinking

  {
    idPrefix: 'autoglm-phone-multilingual',
    label: 'AutoGLM Phone',
    pubDate: '20251211',
    description: 'Mobile phone automation agent. Understands phone screens via multimodal perception and executes automated operations.',
    contextWindow: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision],
    maxCompletionTokens: 4096,
    chatPrice: { input: 'free', output: 'free' }, // free at launch, off the rate card
    hidden: true,
  },


  /// GLM-4.5

  {
    idPrefix: 'glm-4.5v',
    label: 'GLM-4.5 V',
    pubDate: '20250811',
    description: 'Vision-enabled GLM-4.5 model. 64K context, 16K output, interleaved thinking.',
    contextWindow: 65536, // the weights' config
    interfaces: _IF_Vision_Reasoning,
    maxCompletionTokens: 16384,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 0.6, output: 1.8, cache: { read: 0.11 } },
    benchmark: { cbaElo: 1353 },
    hidden: true,
  },
  {
    idPrefix: 'glm-4.5-flash',
    label: 'GLM-4.5 Flash (Free)',
    pubDate: '20250728',
    description: 'Free GLM-4.5 variant with limited concurrency. Prior-gen, superseded by GLM-4.7 Flash.',
    contextWindow: 131072,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 98304,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 'free', output: 'free' },
    hidden: true,
  },
  {
    idPrefix: 'glm-4.5-airx',
    label: 'GLM-4.5 AirX',
    pubDate: '20250728',
    description: 'Extended lightweight GLM-4.5 variant. Interleaved thinking.',
    contextWindow: 131072,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 98304,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 1.1, output: 4.5, cache: { read: 0.22 } },
    hidden: true,
  },
  {
    idPrefix: 'glm-4.5-air',
    label: 'GLM-4.5 Air',
    pubDate: '20250728',
    description: 'Lightweight GLM-4.5 variant. Interleaved thinking.',
    contextWindow: 131072,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 98304,
    parameterSpecs: _PS_Reasoning,
    chatPrice: { input: 0.2, output: 1.1, cache: { read: 0.03 } },
    benchmark: { cbaElo: 1373 },
    hidden: true,
  },
  {
    idPrefix: 'glm-4.5-x',
    label: 'GLM-4.5 X',
    pubDate: '20250728',
    description: 'Z.ai now serves this id with the GLM-5.2 model and its thinking levels. Listed with 128K context.',
    contextWindow: 131072,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Levels,
    chatPrice: { input: 2.2, output: 8.9, cache: { read: 0.45 } },
    hidden: true,
  },
  {
    idPrefix: 'glm-4.5',
    label: 'GLM-4.5',
    pubDate: '20250728',
    description: 'Z.ai now serves this id with the GLM-5.2 model and its thinking levels. Listed with 128K context.',
    contextWindow: 131072,
    interfaces: _IF_Reasoning,
    maxCompletionTokens: 131072,
    parameterSpecs: _PS_Reasoning_Levels,
    chatPrice: { input: 0.6, output: 2.2, cache: { read: 0.11 } },
    benchmark: { cbaElo: 1411 },
    hidden: true, // <lineup> As 5.2
  },


  /// GLM-4, no thinking

  {
    idPrefix: 'glm-4-32b-0414-128k',
    label: 'GLM-4 32B (0414) 128K',
    pubDate: '20250414',
    description: 'GLM-4 32B model with 128K context, 16K output.',
    contextWindow: 131072,
    interfaces: _IF_Chat,
    maxCompletionTokens: 16384,
    chatPrice: { input: 0.1, output: 0.1 },
    hidden: true,
  },

]);


// never listed, though /models may return it: glm-5-code is a 403, code 1220, on a pay-as-you-go key
const _zaiDeniedModelIdPrefixes: string[] = ['glm-5-code'];


/** The table: /models fails or omits ids at will, so the catalog never depends on it */
export function zaiCuratedModelDescriptions(): ModelDescriptionSchema[] {
  return _knownZAIModels.map(model => _zaiModelToDescription(model.idPrefix));
}

/** The listed ids that the table lacks, as hidden arrivals */
export function zaiDiscoverModels(apiModelIds: string[]): ModelDescriptionSchema[] {
  const curatedSet = new Set<string>(_knownZAIModels.map(model => model.idPrefix));
  return apiModelIds
    .filter(id => !curatedSet.has(id) && !_zaiDeniedModelIdPrefixes.some(prefix => id.startsWith(prefix)))
    .map(id => _zaiModelToDescription(id));
}

/** Table order; an id off the table follows the first row whose idPrefix starts it, an unknown one comes last */
export function zaiModelSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema) {
  const aIndex = _zaiTableIndex(a.id);
  const bIndex = _zaiTableIndex(b.id);
  if (aIndex !== -1 && bIndex !== -1)
    return aIndex - bIndex;
  if (aIndex !== -1) return -1;
  if (bIndex !== -1) return 1;
  return a.id.localeCompare(b.id);
}

function _zaiTableIndex(id: string): number {
  const exactIndex = _knownZAIModels.findIndex(m => m.idPrefix === id);
  return exactIndex !== -1 ? exactIndex : _knownZAIModels.findIndex(m => id.startsWith(m.idPrefix));
}


// --- OpenRouter inheritance ---

const _ORT_ZAI_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
] as const);

// only the thinking spec travels (StripImages is a native-endpoint quirk)
const _ORT_ZAI_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndMiscEffort',
] as const satisfies DModelParameterId[]);

// The levels on these rows are api.z.ai's (<lineup> As 5.2, GLM-4.7). OpenRouter routes the ids to other hosts, on the
// original weights: thinking on or off there
const _ORT_ZAI_ON_OFF_IDS: ReadonlySet<string> = new Set([
  'glm-5.1', 'glm-5', 'glm-5-turbo', 'glm-4.7', 'glm-4.6', 'glm-4.5', 'glm-4.5-x',
] satisfies LlmsZAIModelId[]);

/**
 * Lookup for OpenRouter: match an OR Z.ai model ID to a known hardcoded GLM model.
 * OR's `reasoning.supported_efforts` is wrong for GLM (reports [xhigh, high] where the ladder is none/high/max), so
 * the native spec travels; the OR parser subtracts 'none' on mandatory-reasoning models.
 * @param orModelName - The model name after stripping 'z-ai/' and the ':free' or ':tee' suffix (e.g. 'glm-5.2')
 */
export function llmOrtZaiLookup(orModelName: string): OrtVendorLookupResult | undefined {

  // no ref map: a z-ai/ slug is a native idPrefix, or has no row here (glm-5.3-prime, Alibaba's serving of GLM-5.3,
  // takes OpenRouter's own ladder)
  const entry = _knownZAIModels.find(m => m.idPrefix === orModelName);
  if (!entry?.interfaces) return undefined;

  const interfaces = entry.interfaces.filter(i => _ORT_ZAI_IF_ALLOWLIST.has(i));

  const parameterSpecs = (_ORT_ZAI_ON_OFF_IDS.has(entry.idPrefix) ? _PS_Reasoning : entry.parameterSpecs)
    ?.filter(spec => _ORT_ZAI_PARAM_ALLOWLIST.has(spec.paramId))
    .map(spec => ({ ...spec }));

  return { pubDate: entry.pubDate, interfaces, parameterSpecs };
}


function _zaiModelToDescription(zaiModelId: string): ModelDescriptionSchema {
  return fromManualMapping(_knownZAIModels, zaiModelId, undefined, undefined, {
    idPrefix: zaiModelId,
    label: zaiModelId.replaceAll(/[_-]/g, ' '),
    description: 'New Z.ai Model',
    contextWindow: 128000,
    maxCompletionTokens: 4096,
    interfaces: [LLM_IF_OAI_Chat],
    hidden: true,
  });
}
