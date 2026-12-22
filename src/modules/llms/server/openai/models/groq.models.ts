import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { type KnownLink, type KnownModel, formatPubDate, fromManualMapping, llmDevCheckModels_DEV, llmsDefineModels, llmsLabelUncurated } from '../../models.mappings';
import { wireGroqModelsListOutputSchema } from '../wiretypes/groq.wiretypes';


/* <lineup>
 * GPT OSS      20B, 120B
 * Safeguard    Llama Guard 4 -> GPT OSS Safeguard 20B, a safety classifier
 * Qwen         Qwen 3.6 27B -> Qwen 3.8 27B
 * Meta         Muse Spark Open
 * MiniMax      M2.7
 * Gone         Llama 3.1 8B and 3.3 70B (Enterprise only now), Llama 4 Scout and Maverick, Qwen 3 32B, Qwen 2.5, QwQ,
 *              DeepSeek R1 distills, Kimi K2, Compound and Compound Mini (no successor); ALLaM 2 7B, off the docs, which
 *              still lists and answers
 *
 * GPT OSS      the only models with prompt caching
 * Qwen 3.8     thinks only when asked: with no effort, 'none' or 'default' it answers without reasoning
 * Enterprise   Muse Spark Open and MiniMax M2.7: no price, and not on standard keys
 * </lineup> */

/* <upkeep>
 * sources    console.groq.com/docs/*.md, fetched raw, not through web search. models.md lists them; the cards model/<id>.md
 *            have the price (the PRICING block: input, cached input, output), max output and image limits; deprecations.md
 *            has the shutdown dates and replacements, and decides removals. reasoning.md: each family's effort values;
 *            prompt-caching.md: which models cache; vision.md: an image cap that lags the cards. groq.com/pricing renders
 *            client-side, docs/pricing.md 404s, and the changelog lags launches by months and skips price changes
 * keys       GROQ_API_KEY, on the free plan: per model 10 requests a minute, 100 a day and 8K tokens a minute, and on
 *            Qwen 3.8 1K output tokens a minute. Pace the probes, with small prompts and capped output
 * list       /openai/v1/models: context_window and max_completion_tokens, which the rows must match (a mismatch warns), and
 *            the cards' prices, unparsed. A model stays listed, and 'Production' in models.md, until its shutdown date
 * alive      standard keys do not list the Enterprise-only models: MiniMax M2.7 404s, Muse Spark Open 400s
 *            'model_terms_required' until an org admin accepts its terms
 * probe      unknown fields 400, so acceptance counts. A nonsense reasoning_effort prints the API's enum, a real value
 *            that the model lacks prints the model's own. A card's image cap: confirm it with one image over it. A cache
 *            hit shows in about one repeat of four
 * followers  TogetherAI (`// = groq.models.ts`); names (prettyShortChatModelName, gpt-oss); x_groq stats in openai.parser.ts
 * traps      Cloudflare 403s (error 1010) clients that do not look like a browser, Python's urllib among them: use curl
 * </upkeep> */


// dev options
const DEV_DEBUG_GROQ_MODELS = Release.IsNodeDevBuild; // not in staging to reduce noise


const _PS_GptOss: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] }, // Groq refuses 'none'
];


// --- Groq Model ID inference (auto-derived from _knownGroqModels) ---
export type LlmsGroqModelId = typeof _knownGroqModels[number]['idPrefix'];

type _GroqModelDef = (KnownModel & { pubDate: string }) | KnownLink;

const _knownGroqModels = llmsDefineModels<_GroqModelDef>()([

  {
    isPreview: true,
    idPrefix: 'meta-models/muse-spark-open',
    label: 'Muse Spark Open (Preview)',
    pubDate: '20261015', // = metaai.models.ts 'muse-spark-open'
    description: 'Meta open-weight MoE (816B total, 42B active). Always reasons, tool use, structured outputs, vision (max 5 images). 131K context, 131K max output. ~350 t/s on Groq. Enterprise-only: pricing on request.',
    contextWindow: 131072,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: [
      { paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high', 'xhigh'] }, // per docs/reasoning: thinks always, xhigh by default
    ],
  },
  {
    isPreview: true,
    idPrefix: 'qwen/qwen3.8-27b',
    label: 'Qwen 3.8 · 27B (Preview)',
    pubDate: '20260805', // the weights' release on HF
    description: 'Qwen3.8 27B by Alibaba Cloud. Multimodal (vision + text, max 3 images / 20MB), frontier-level agentic coding for its size, thinking/instruct modes, tool use, structured outputs. 131K context, 16K max output. ~450 t/s on Groq.',
    contextWindow: 131072,
    maxCompletionTokens: 16384,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: [
      // starts at 'medium', the model's plain thinking mode ('low' and 'high' add a prompt): Groq's own default is not to think
      { paramId: 'llmVndOaiEffort', enumValues: ['none', 'low', 'medium', 'high'], initialValue: 'medium' }, // per docs/reasoning. 'low' thinks less than 'medium'; 'high' untested past 950 tokens, the free key's cap
    ],
    chatPrice: { input: 0.80, output: 4.00 }, // no cache: the list's input_cache_read rate for it does not apply
    benchmark: { cbaElo: 1436 },
  },
  {
    isPreview: true,
    idPrefix: 'minimaxai/minimax-m2.7',
    label: 'MiniMax M2.7 (Preview)',
    pubDate: '20260318', // MiniMax's release; MiniMax has since retired it
    description: 'MiniMax M2.7 MoE (229B total, ~10B active). Interleaved thinking for agentic workflows, tool use, coding. 196K context, 131K max output. ~260 t/s on Groq. Enterprise-only: pricing on request.',
    contextWindow: 196608,
    maxCompletionTokens: 131072,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    benchmark: { cbaElo: 1415 },
  },
  {
    idPrefix: 'openai/gpt-oss-120b',
    label: 'GPT OSS 120B',
    pubDate: '20250805',
    description: 'OpenAI flagship open-weight MoE (120B total, 5.1B active). Reasoning, browser search, code execution. 131K context, 65K max output. ~500 t/s on Groq.',
    contextWindow: 131072,
    maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    parameterSpecs: _PS_GptOss,
    chatPrice: { input: 0.33, output: 0.71, cache: { read: 0.17 } },
    benchmark: { cbaElo: 1352 },
  },
  {
    isPreview: true,
    idPrefix: 'openai/gpt-oss-safeguard-20b',
    label: 'GPT OSS Safeguard 20B (Preview)',
    pubDate: '20251029',
    description: 'OpenAI safety classification model (20B MoE). Purpose-built for content moderation with Harmony response format. 131K context, 65K max output. ~1000 t/s on Groq.',
    contextWindow: 131072,
    maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    parameterSpecs: _PS_GptOss,
    chatPrice: { input: 0.17, output: 0.36, cache: { read: 0.09 } },
  },
  {
    idPrefix: 'openai/gpt-oss-20b',
    label: 'GPT OSS 20B',
    pubDate: '20250805',
    description: 'OpenAI efficient open-weight MoE (20B total, 3.6B active). Tool use, browser search, code execution. 131K context, 65K max output. ~1000 t/s on Groq.',
    contextWindow: 131072,
    maxCompletionTokens: 65536,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    parameterSpecs: _PS_GptOss,
    chatPrice: { input: 0.17, output: 0.36, cache: { read: 0.09 } },
    benchmark: { cbaElo: 1318 },
  },

]);


const groqDenyList: string[] = [
  'whisper-',
  'distil-whisper',
  'playai-tts',
  'canopylabs/orpheus', // TTS models
  'llama-prompt-guard', // Text classification models
  'allam-2-7b', // gone from the docs and prices, still listed
];

export function groqModelFilter(model: { id: string }): boolean {
  return !groqDenyList.some(prefix => model.id.includes(prefix));
}

export function groqModelToModelDescription(_model: unknown): ModelDescriptionSchema {
  const model = wireGroqModelsListOutputSchema.parse(_model);

  // warn if the context window parsed is different than the mapped
  const knownModel = _knownGroqModels.find(base => model.id.startsWith(base.idPrefix));
  if (!knownModel)
    console.log(`groq.models: unknown model ${model.id}`, model);
  if (knownModel && model.context_window !== knownModel.contextWindow)
    console.warn(`groq.models: context window mismatch for ${model.id}: expected ${model.context_window} !== ${knownModel.contextWindow}`);
  if (knownModel?.maxCompletionTokens && model.max_completion_tokens !== knownModel.maxCompletionTokens)
    console.warn(`groq.models: max completion tokens mismatch for ${model.id}: expected ${model.max_completion_tokens} !== ${knownModel.maxCompletionTokens}`);

  const description = fromManualMapping(_knownGroqModels, model.id, model.created, undefined, {
    idPrefix: model.id,
    label: llmsLabelUncurated(model.id.replaceAll(/[_-]/g, ' ')),
    description: 'New Groq arrival, not yet curated - capabilities unverified.',
    contextWindow: model.context_window || null, // API value when present; null (not a guess) otherwise
    interfaces: [LLM_IF_OAI_Chat],
    hidden: true,
  });

  // Groq's 'created' is a real date per model: the pubDate, for the "new" badge, of a model without one
  if (description.pubDate === undefined && description.created)
    description.pubDate = formatPubDate(description.created);

  if (model?.owned_by?.length)
    description.label = `[${model.owned_by}] ${description.label}`;

  return description;
}

export function groqValidateModelDefs_DEV(apiModelIds: string[]): void {
  if (DEV_DEBUG_GROQ_MODELS) {
    llmDevCheckModels_DEV('Groq', apiModelIds, _knownGroqModels.map(m => m.idPrefix), {
      checkUnknown: false,
      ignoreStale: ['minimaxai/minimax-m2.7', 'meta-models/muse-spark-open'], // Enterprise only
    });
  }
}


export function groqModelSortFn(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  if (a.hidden && !b.hidden)
    return 1;
  if (!a.hidden && b.hidden)
    return -1;

  const aIndex = _knownGroqModels.findIndex(base => a.id.startsWith(base.idPrefix));
  const bIndex = _knownGroqModels.findIndex(base => b.id.startsWith(base.idPrefix));
  if (aIndex !== -1 && bIndex !== -1)
    return aIndex - bIndex;

  return a.id.localeCompare(b.id);
}