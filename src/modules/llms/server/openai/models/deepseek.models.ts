import { LLM_IF_HOTFIX_StripImages, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { LlmsDeepseekWire } from '../../../shared/llm.isomorphic';
import type { ModelDescriptionSchema } from '../../llm.server.types';

import { llmsDefineManualMappings, fromManualMapping, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * Flash      V4 Flash, V4 Flash Vision Exp -> V4.1 Flash (deepseek-flash), GA 2026-09-10 -> 1017 -> 1214
 * Pro        V4 Pro (deepseek-v4-pro), preview 2026-04-24 -> 0813
 * Gone       V4 Flash and V4 Flash Vision Exp (2026-09-10); deepseek-chat and deepseek-reasoner, past their announced 2026-07-24
 *            retirement: unlisted, all answered by deepseek-flash at its price. Their rows are documentation
 *
 * V4.1 Flash 552B MoE, 8B active on prefill and 16B on decode; native image input; DeepSeek's web tools
 * V4 Pro     1.6T MoE, 49B active; reads no images; DeepSeek's web tools are a 400
 * Both       1M context; thinking on by default, effort low|high|max, and 'none' turns it off
 * Chat, Reasoner   deepseek-flash with thinking off and on by default. deepseek-coder answers as Chat: no row, denied below
 * </lineup> */

/* <upkeep>
 * sources    api-docs.deepseek.com/{quick_start/pricing,api/list-models,updates,guides/thinking_mode,guides/web_tools}/, with the
 *            trailing slash (else a 302). Release notes first: weights change in place, and new versions come with new prices.
 *            Pricing has context, output and the feature matrix, and its MODEL VERSION row names the build and wins.
 *            thinking_mode has the effort enum and the requested-to-actual map; web_tools names the models that take them.
 *            Blocked: a web search for the prices and models, or GitHub
 * keys       DEEPSEEK_API_KEY
 * list       /models: the two current undated ids; client_metadata['deepseek-harness'].badge.text carries the flash build
 *            ('1214'). Retired ids answer unlisted
 * builds     swapped in place behind the undated ids, and dated ids 400 ("The supported API model names are ..."): a build is
 *            unpinnable here, so the label carries it. OpenRouter, Alibaba and Modular list dated snapshots. Tells: the MODEL
 *            VERSION row, the flash badge, and system_fingerprint, which also moves with serving changes: flash
 *            73542ed2c8053d571c85d712aa4ac397, pro d400d062347a13495558bb956f2a0a0c. Self-report is worthless: pro claims V3,
 *            Claude or Qwen
 * probe      live effort enum none|minimal|low|medium|high|xhigh|ultra|max; the docs map minimal to low, medium and xhigh to
 *            high, ultra to max, and pro's prompt tokens show it on 1-token calls: one count per mapped level. On Chat
 *            Completions thinking and reasoning_effort are separate top-level fields: an effort nested in thinking is ignored,
 *            and effort 'none' turns thinking off. Thinking 'adaptive', undocumented, acts as 'enabled', and is not exposed
 * price      the peak card: peak is 01:00-04:00 and 06:00-10:00 UTC, Mon-Fri except Chinese public holidays, off-peak is half.
 *            Prices have no time dimension, so the upper bound shows, 2x the off-peak cost. Revisit if they gain one
 * followers  Auto picks; copies of these rows in alibaba, together and minimax (`// = deepseek.models.ts`); hosts with DeepSeek
 *            rows: alibaba, fireworksai, together, baseten, modular, mistral, bedrock, ollama, minimax. OpenRouter's deepseek/
 *            ids take pubDate from `created` and efforts from supported_efforts, no lookup here. The deepseek dialect in
 *            openai.chatCompletions.ts and deepseek.messageCreate.ts; names (dMessageUtils.tsx)
 * traps      test vision with a color, not a 200: pro answers about an image it did not see
 * protocol   kb/modules/LLM-deepseek-messages.md: wire choice, the Messages contract, web tools, errors
 * </upkeep> */


// --- Deepseek Model ID inference (auto-derived from _knownDeepseekChatModels) ---
export type LlmsDeepseekModelId = typeof _knownDeepseekChatModels[number]['idPrefix'];


const IF_4 = [LLM_IF_HOTFIX_StripImages, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn];

// listed only when the service speaks Messages (deepseekModelToModelDescription): DeepSeek's own web tools, and the standard
// web_search, which that wire serves to both models and which a model without the web tools lists
const _messagesWireParamIds: ReadonlySet<string> = new Set(['llmVndDeepseekWebSearch', 'llmVndDeepseekReadUrl', 'llmVndAntWebSearch']);

const _knownDeepseekChatModels = llmsDefineManualMappings([
  {
    idPrefix: 'deepseek-flash',
    label: 'DeepSeek V4.1 Flash (1214)',
    pubDate: '20261214', // the build's date, not the GA of V4.1
    description: 'Multimodal MoE (552B, 8B active on input) with 1M context and native image input; 1214 checkpoint released by DeepSeek on 2026-12-14, with parallel tool calls for faster agentic tasks and stronger computer use. Ahead of V4 Pro on agentic benchmarks at a fraction of the price. Supports extended thinking modes, JSON output, and function calling.',
    contextWindow: 1_048_576,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: [
      { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
      { paramId: 'llmVndDeepseekWebSearch' },
      { paramId: 'llmVndDeepseekReadUrl' },
    ],
    maxCompletionTokens: 131072, // house cap; live ceiling is 393216 (384K)
    chatPrice: { input: 0.3, output: 1.2, cache: { read: 0.006 } }, // images bill as input tokens, by their dimensions
    benchmark: { cbaElo: 1474 }, // lmarena: deepseek-v4.1-flash-20260910-max, 2026-11-22 board (off the 2026-12-15 board); no 1214 row
  },
  {
    idPrefix: 'deepseek-v4-pro',
    label: 'DeepSeek V4 Pro (0813)',
    pubDate: '20260424', // the preview's date, kept: the 0813 build replaced it on this id
    description: 'Premium reasoning model with 1M context, released GA by DeepSeek on 2026-08-13 with much stronger agentic and tool-use behavior. Supports extended thinking modes, JSON output, and function calling.',
    contextWindow: 1_048_576,
    interfaces: [...IF_4, LLM_IF_OAI_Reasoning], // IF_4 strips images: pro accepts image parts but silently drops them
    parameterSpecs: [
      // 'low' skips a hidden preamble that 'high' and 'max' add: 78 and 91 prompt tokens over 'none' and 'low', with one tool.
      // flash adds 24 whenever it thinks, the same at every level
      { paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] },
      { paramId: 'llmVndAntWebSearch' }, // the standard web_search: DeepSeek's own web tools are a 400 on this model
    ],
    maxCompletionTokens: 131072, // house cap; live ceiling is 393216 (384K)
    chatPrice: { input: 1.32, output: 3.96, cache: { read: 0.044 } },
    benchmark: { cbaElo: 1464 }, // lmarena: deepseek-v4-pro-high-20260813
  },
  // retired ids: <lineup> Gone
  {
    idPrefix: 'deepseek-v4-flash',
    label: 'DeepSeek V4 Flash (legacy)',
    pubDate: '20260424',
    description: 'Retired 2026-09-10: requests on this id are served by DeepSeek V4.1 Flash at its price.',
    contextWindow: 1_048_576,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    maxCompletionTokens: 131072,
    chatPrice: { input: 0.3, output: 1.2, cache: { read: 0.006 } },
    isLegacy: true,
  },
  {
    idPrefix: 'deepseek-v4-flash-vision-exp',
    label: 'DeepSeek V4 Flash Vision (legacy)',
    pubDate: '20260821',
    description: 'Retired 2026-09-10: requests on this id are served by DeepSeek V4.1 Flash at its price.',
    contextWindow: 1_048_576,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }],
    maxCompletionTokens: 131072,
    chatPrice: { input: 0.3, output: 1.2, cache: { read: 0.006 } },
    isLegacy: true,
  },
  {
    idPrefix: 'deepseek-reasoner',
    label: 'DeepSeek Reasoner (legacy)',
    description: 'Legacy alias: routes to DeepSeek V4.1 Flash with thinking enabled. Past its announced 2026-07-24 retirement, still served.',
    contextWindow: 1_048_576,
    interfaces: [...IF_4, LLM_IF_OAI_Reasoning],
    maxCompletionTokens: 65536,
    chatPrice: { input: 0.3, output: 1.2, cache: { read: 0.006 } },
    isLegacy: true,
  },
  {
    idPrefix: 'deepseek-chat',
    label: 'DeepSeek Chat (legacy)',
    description: 'Legacy alias: routes to DeepSeek V4.1 Flash with thinking disabled. Past its announced 2026-07-24 retirement, still served.',
    contextWindow: 1_048_576,
    interfaces: IF_4,
    maxCompletionTokens: 65536,
    chatPrice: { input: 0.3, output: 1.2, cache: { read: 0.006 } },
    isLegacy: true,
  },
]);

const _unsupportedModelIds = [
  'deepseek-coder',
];

export function deepseekModelFilter(deepseekModelId: string) {
  return !_unsupportedModelIds.includes(deepseekModelId);
}

/** `wire` is the one the service speaks (llmsDeepseekWire): what only the Messages wire carries is not listed on Chat Completions */
export function deepseekModelToModelDescription(deepseekModelId: string, wire: LlmsDeepseekWire): ModelDescriptionSchema {
  const description = fromManualMapping(_knownDeepseekChatModels, deepseekModelId, undefined, undefined, {
    idPrefix: deepseekModelId,
    label: llmsLabelUncurated(deepseekModelId.replaceAll(/[_-]/g, ' ')),
    description: 'New DeepSeek arrival, not yet curated - capabilities and context window unverified.',
    contextWindow: null,
    interfaces: [LLM_IF_OAI_Chat],
    hidden: true,
  });
  return (wire === 'messages' || !description.parameterSpecs) ? description
    : { ...description, parameterSpecs: description.parameterSpecs.filter(spec => !_messagesWireParamIds.has(spec.paramId)) };
}

export function deepseekModelSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema) {
  const aIndex = _knownDeepseekChatModels.findIndex(m => a.id.startsWith(m.idPrefix));
  const bIndex = _knownDeepseekChatModels.findIndex(m => b.id.startsWith(m.idPrefix));
  if (aIndex !== -1 && bIndex !== -1)
    return aIndex - bIndex;
  return a.id.localeCompare(b.id);
}
