import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { llmDevCheckModels_DEV, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * Nemotron Ultra    3 Ultra 550B, hidden while it does not answer
 * Nemotron Super    3.5 Super VL 120B
 * Nemotron fast     3.5 Lightning 30B
 * Nemotron compact  3.5 Bolt E4B, hidden while it does not answer
 * Nemotron omni     3 Nano Omni 30B
 * Hosted            Qwen4 35B, Inkling 2 Small, Inkling 2 Mini; hidden: GLM 5.3 Flash, Step 5 Preview, MiniMax M3.1 Flash,
 *                   Kimi K3.1 Pro
 * Hidden            Safety Guard 8B v3, Laguna XS 2.1, Ising Calibration 1.5 31B, Riva Translate 4B v2: niche or not chat
 * Gone              Gemma 4 31B, Muse Glimmer 30B, Mistral Large 4, gpt-oss 20B, Nemotron 3.5 Content Safety: 410. Elsewhere:
 *                   Gemma 4 on Gemini, Mistral Large 4 on Mistral, Muse Glimmer on OpenRouter, gpt-oss 20B on Groq.
 *                   Gemma 3, Cosmos Reason 2 8B: still listed, denied
 *
 * Switch            thinking on or off by chat_template_kwargs { thinking } (_PS_Thinking): Nemotron, Qwen4, Laguna.
 *                   Measured on Nemotron 3 and 3.5 and on Qwen4; Bolt starts with it off
 * Always reason     Inkling 2, GLM 5.3 Flash, Step 5, MiniMax M3.1 Flash: no switch holds, see each row
 * </lineup> */

/* <upkeep>
 * sources    the harvest (tools) merges GET /v1/models, the build.nvidia.com cards and NGC, and probes every id. It is the
 *            ground truth, not a web search. Its harvest-latest.json is committed: the diff of a run is the review, and the
 *            refreshed file goes in the commit with the table
 * keys       NVIDIANIM_API_KEY, a free trial: its terms allow training on prompts and forbid production use. About 40
 *            requests a minute per account: probe one at a time
 * list       ids only: `created` is a constant, `owned_by` the id prefix. A stale superset, about half retired
 * alive      the harvest's probe classes. 410 states the end-of-life date. 404 'Function not found for account' and probe
 *            errors are per account: before denying, look in PostHog for successful aix_chat_generate_completed on host
 *            integrate.api.nvidia.com in the last 14 days, and deny only with none. A free-tier timeout or a 400 'DEGRADED
 *            function' is no retirement: hide
 * context    measured: an oversized prompt's 400 states the limit, and a 200 means silent truncation. The cards are wrong on
 *            about a quarter of the models, both ways, up to 8x
 * probe      unknown top-level fields are refused: 400 'Unsupported parameter', or 422 'content safety screening' on the
 *            stack that serves Qwen4 and Inkling 2. Unknown chat_template_kwargs pass, so their acceptance means little
 * remove     a row goes when its id is dead on every account, 410s, has no chat route, or its NGC DEPRECATION date is past or
 *            days away. Retirements come about every 2 weeks, mostly undated; NGC dates move and get withdrawn
 * deny       regenerated on every run, grouped by class: each listed id that is neither a row nor a live chat model. Rows plus
 *            denied cover /v1/models, so an id outside both is new and shows at once, labeled '[?]': NVIDIA is often the
 *            first host of an open model. A dated id carries `// EOL <date>`; an id that leaves /v1/models leaves the list
 * rows       new: alive chat models; embeddings, rerankers, parsers and guards only hidden. pubDate: the creator's row, with
 *            `// = <file> '<id>'`, else the catalog createdDate: the creator's date on NVIDIA's own models, marked on the
 *            others. A borrowed score is the creator's minus 2, so that native vendors and paid hosts win the Auto picks.
 *            Price: _freePrice. Display order: flagships first, hidden last
 * reasoning  _PS_Thinking only where thinking:false removes reasoning_content and no trace leaks into the content
 *            ('</think>'). A native reasoning_effort takes llmVndOaiEffort with the probed enum
 * followers  Auto picks, last in every domain; the 'nvidianim' block in openai.chatCompletions.ts, which sends
 *            reasoning_effort for openai/gpt-oss ids only; nvidiaNIMHeuristic for custom hosts; llm-listing-checker;
 *            fireworksai and together copy the Nemotron 3 Ultra pubDate
 * tools      tools/develop/nvidianim-catalog-sync (README): 30-45 min with probes, --skip-probes without a key
 * </upkeep> */


// --- NVIDIA NIM Model ID inference (auto-derived from _knownNvidiaNIMModels) ---
export type LlmsNvidiaNIMModelId = typeof _knownNvidiaNIMModels[number]['id'];


// Thinking on or off: no levels, as depth control is unverified on NVIDIA's serving stacks
const _PS_Thinking = [{ paramId: 'llmVndMiscEffort' as const, enumValues: ['none', 'high'] }];

const _freePrice: ModelDescriptionSchema['chatPrice'] = { input: 'free', output: 'free' };

type _NvidiaNIMModelDef = Omit<ModelDescriptionSchema, 'id' | 'created' | 'updated' | 'pubDate'> & {
  id: string;
  pubDate: string;
};

const _knownNvidiaNIMModels = [

  // --- NVIDIA Nemotron (first-party) ---
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b',
    label: 'Nemotron 3 Ultra 550B',
    description: 'NVIDIA flagship open hybrid Mamba-Transformer MoE (550B, 55B active), 1M context, reasoning and tool use.',
    contextWindow: 1048576,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    parameterSpecs: _PS_Thinking,
    benchmark: { cbaElo: 1427 - 2 }, // lmarena: nvidia-nemotron-3-ultra-550b-a55b-nvfp4
    chatPrice: _freePrice,
    pubDate: '20260604',
    hidden: true, // 404 'Function not found' for our key, while still listed: show it once it answers
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    label: 'Nemotron 3.5 Super VL 120B',
    description: 'Nemotron 3.5 Super early access: multimodal MoE (120B, 12B active) with image inputs, 1M context, reasoning and tool use.',
    contextWindow: 1000000, // the card says 262144
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    parameterSpecs: _PS_Thinking,
    benchmark: { cbaElo: 1415 - 2 }, // lmarena: nvidia-nemotron-3.5-super-vl-120b-a12b-nvfp4
    chatPrice: _freePrice,
    pubDate: '20261015',
  },
  {
    id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    label: 'Nemotron 3.5 Lightning 30B',
    description: 'Fastest Nemotron MoE (30B, 3B active), 1M context, reasoning and tool use. Text only.',
    contextWindow: 1000000, // the card says 1048576
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    parameterSpecs: _PS_Thinking,
    benchmark: { cbaElo: 1351 - 2 }, // lmarena: nvidia-nemotron-3.5-lightning-30b-a3b-nvfp4
    chatPrice: _freePrice,
    pubDate: '20260811',
  },
  {
    id: 'nvidia/nemotron-3.5-bolt-e4b',
    label: 'Nemotron 3.5 Bolt E4B',
    description: 'Compact Nemotron 3.5 for reasoning, tool calling and agentic chat, with image inputs and 128K context. Thinking is off by default.',
    contextWindow: 131072, // the card says 65536
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision], // reads images, although the card says text only
    parameterSpecs: _PS_Thinking,
    chatPrice: _freePrice,
    pubDate: '20261022',
    hidden: true, // no answer in 75s: show it once it answers
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    label: 'Nemotron 3 Nano Omni 30B',
    description: 'Omni-modal Nemotron Nano (image, video and audio inputs), 1M context, reasoning.',
    contextWindow: 1000000, // the card says 262144
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    parameterSpecs: _PS_Thinking,
    chatPrice: _freePrice,
    pubDate: '20260428',
  },

  // --- Third-party open models ---
  {
    id: 'qwen/qwen4-35b-a3b',
    label: 'Qwen4 35B',
    description: 'Alibaba open-weight Qwen4 multimodal MoE (35B, 3B active) with image inputs, tool calling and the full 1M context.',
    contextWindow: 1048576,
    // images per the card, not confirmed live: image probes returned 503
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // reasoning_effort 'none' also turns thinking off, 'low' shortens the trace, 'medium' and 'max' 400; the adapter sends none
    parameterSpecs: _PS_Thinking,
    chatPrice: _freePrice,
    pubDate: '20261204', // = alibaba.models.ts 'qwen4-35b-a3b'
  },
  {
    id: 'thinkingmachines/inkling-2-small',
    label: 'Inkling 2 Small',
    description: 'Thinking Machines Lab open-weight multimodal MoE (594B, 17B active) for agentic and tool-use work, with image inputs and the full 1M context. Always reasons.',
    contextWindow: 1048576,
    // images per the card, not confirmed live: image probes returned 503
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // no switch: chat_template_kwargs change nothing, and reasoning_effort 'none' moves the trace into the content (Fireworks
    // turns it off cleanly); low, high and max reason alike
    benchmark: { cbaElo: 1412 - 2 }, // lmarena: inkling-2-small
    chatPrice: _freePrice,
    pubDate: '20261109', // = together.models.ts 'thinkingmachines/Inkling-2-Small'
  },
  {
    id: 'thinkingmachines/inkling-2-mini',
    label: 'Inkling 2 Mini',
    description: 'Smaller and faster Inkling 2 from Thinking Machines Lab, with image inputs, tool calling and the full 1M context. Always reasons.',
    contextWindow: 1048576,
    // images per the card, not confirmed live: image probes returned 503
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // no switch: chat_template_kwargs and every reasoning_effort, 'none' included, still reason
    chatPrice: _freePrice,
    pubDate: '20261121', // = fireworksai.models.ts 'accounts/fireworks/models/inkling-2-mini'
  },
  {
    id: 'z-ai/glm-5.3-flash',
    label: 'GLM 5.3 Flash',
    description: 'Z.ai multimodal Flash on a new 320B MoE base (18B active), with image inputs, tool calling and the full 1M context. Always reasons.',
    contextWindow: 1048576,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // no switch: chat_template_kwargs thinking:false is byte-identical to no kwargs (reasoning_content either way, as on Z.ai
    // where thinking is compulsory), enable_thinking:false likewise; reasoning_effort is accepted unvalidated ('xhigh' 200s)
    benchmark: { cbaElo: 1477 - 2 }, // lmarena: glm-5.3-flash
    chatPrice: _freePrice,
    pubDate: '20260825', // = zai.models.ts 'glm-5.3-flash'
    hidden: true, // the first byte takes minutes on the free endpoint
  },
  {
    id: 'stepfun-ai/step-5-preview',
    label: 'Step 5 Preview',
    description: 'StepFun multimodal MoE preview (~600B, 27B active) with image inputs, tool calling and the full 1M context. Always reasons.',
    contextWindow: 1048576, // by bracketing, as its 400 states no limit: a 1.04M-token prompt is read whole, 1.1M 400s
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // no switch: thinking:false, enable_thinking:false and reasoning_effort 'none' all leak the trace into the content, ending in
    // '</think>'. reasoning_effort low..max is validated and scales the trace; the adapter does not send it here
    benchmark: { cbaElo: 1448 - 2 }, // lmarena: step-5-preview
    chatPrice: _freePrice,
    pubDate: '20261015', // the catalog createdDate
    hidden: true, // no answer in 75s: show it once it answers
  },
  {
    id: 'minimaxai/minimax-m3.1-flash',
    label: 'MiniMax M3.1 Flash',
    description: 'MiniMax open-weight multimodal MoE for coding and agentic work, with image inputs, tool calling and the full 1M context. Always reasons.',
    contextWindow: 1048576, // the card says 262144
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    // no switch: chat_template_kwargs thinking:false leaves the prompt unchanged and still returns reasoning_content, as on
    // MiniMax. No benchmark: no M3.1 row on lmarena
    chatPrice: _freePrice,
    pubDate: '20261019', // = minimax.models.ts 'MiniMax-M3.1-Flash'
    hidden: true, // no answer in 75s: show it once it answers
  },
  {
    id: 'moonshotai/kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro',
    description: 'Moonshot open-weight flagship for coding and long-horizon agentic work, with image inputs, tool calling and 1M context.',
    contextWindow: 1048576, // the card's, not measured: it has not answered our key yet
    // images per the card, not confirmed live
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    benchmark: { cbaElo: 1484 - 2 }, // lmarena: kimi-k3.1-pro-max
    chatPrice: _freePrice,
    pubDate: '20261023', // = moonshot.models.ts 'kimi-k3.1-pro'
    hidden: true, // no answer in 120s: show it once it answers
  },

  // --- Hidden: niche, unreliable or not chat ---
  {
    id: 'poolside/laguna-xs-2.1',
    label: 'Laguna XS 2.1',
    description: 'Poolside compact coding-focused reasoning model. Can be slow to cold-start on the free endpoint.',
    contextWindow: 262144,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning],
    parameterSpecs: _PS_Thinking,
    chatPrice: _freePrice,
    pubDate: '20260715', // the catalog createdDate
    hidden: true,
  },
  {
    id: 'nvidia/riva-translate-4b-instruct-v2',
    label: 'Riva Translate 4B v2',
    description: 'Translation-specialized model (37 languages, few-shot prompting), 8K context.',
    contextWindow: 8192,
    interfaces: [LLM_IF_OAI_Chat],
    chatPrice: _freePrice,
    pubDate: '20260727',
    hidden: true,
  },
  {
    id: 'nvidia/ising-calibration-1.5-31b',
    label: 'Ising Calibration 1.5 31B',
    description: 'NVIDIA quantum-calibration VLM, preview (domain-specific, not for general chat).',
    contextWindow: 131072, // the card says 262144
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision],
    chatPrice: _freePrice,
    pubDate: '20260720',
    hidden: true,
  },
  // guard models: listed for programmatic users
  {
    id: 'nvidia/llama-3.1-nemotron-safety-guard-8b-v3',
    label: 'Nemotron Safety Guard 8B v3',
    description: 'NVIDIA content-safety classifier (not a chat model).',
    contextWindow: 131072, // the card says 8192
    interfaces: [LLM_IF_OAI_Chat],
    chatPrice: _freePrice,
    pubDate: '20251028',
    hidden: true,
  },

] as const satisfies readonly _NvidiaNIMModelDef[];

// Rows kept after their id left /v1/models, so that the Auto picks naming them stay type-valid. The DEV drift check skips
// them, so that its warning always means a new retirement
const _delistedNvidiaNIMIds = new Set<string>([]);


// Deny list: listed ids that are dead or do not serve chat, dropped from the listing
const _retiredNvidiaNIMIds = [
  // dead-entitlement: 404 "Function not found for account" - deployment removed
  'google/gemma-3-12b-it', 'google/gemma-3-4b-it', 'nvidia/cosmos-reason2-8b',
  'nvidia/llama-3.1-nemoguard-8b-topic-control', // TensorRT CUDA 500s on every account before the 404
  // no-chat-route: embeddings / CLIP - not servable on /chat/completions
  'bigcode/starcoder2-15b', 'snowflake/arctic-embed-l',
  'nvidia/embed-qa-4', 'nvidia/llama-3.2-nemoretriever-1b-vlm-embed-v1', 'nvidia/llama-3.2-nv-embedqa-1b-v1',
  'nvidia/nemotron-3.5-embed-1b', 'nvidia/nemotron-3.5-embed-8b',
  'nvidia/nv-embedqa-mistral-7b-v2', 'nvidia/nvclip',
  'nvidia/nemotron-3.5-decision-8b', 'perplexity-ai/pplx-decider-v1.3', // decision classifiers
  // not chat models
  'fastino/gliner2-pii', // PII span extractor; timed out at 45s and at 120s
  'nvidia/ai-synthetic-video-detector', // 404 'Function ... not found' for our key
] as const;


/// Heuristic - used by the generic 'openai' dialect to route pre-existing custom-host services to this parser

export function nvidiaNIMHeuristic(oaiUrl: string): boolean {
  return oaiUrl.toLowerCase().includes('integrate.api.nvidia.com');
}


const _knownById = new Map<string, _NvidiaNIMModelDef>(_knownNvidiaNIMModels.map(m => [m.id, m]));
const _knownOrder = new Map<string, number>(_knownNvidiaNIMModels.map((m, i) => [m.id, i]));
const _retiredIds = new Set<string>(_retiredNvidiaNIMIds);

export function nvidiaNIMModelsToModelDescriptions(maybeModels: { id?: unknown, owned_by?: unknown }[]): ModelDescriptionSchema[] {

  const apiIds = maybeModels.map(m => m.id).filter((id): id is string => typeof id === 'string');

  // [DEV] a row whose id left the list is stale and breaks its users: remove it. New ids are not flagged: they show as '[?]'
  if (Release.IsNodeDevBuild)
    llmDevCheckModels_DEV('NVIDIA NIM', apiIds, _knownNvidiaNIMModels.filter(m => !_delistedNvidiaNIMIds.has(m.id)).map(m => m.id), { checkUnknown: false });

  return apiIds
    .filter(id => !_retiredIds.has(id))
    .map((id): ModelDescriptionSchema => {
      const known = _knownById.get(id);
      if (known) {
        const { id: _id, ...rest } = known;
        return { id, ...rest };
      }
      // a new arrival, neither a row nor denied: shown, with no metadata. It cannot win an Auto pick, as the picks prefer
      // models with a score and the rows hold them
      return {
        id,
        label: llmsLabelUncurated(id.includes('/') ? id.slice(id.indexOf('/') + 1) : id),
        description: `New NVIDIA catalog arrival '${id}', not yet curated - capabilities and context window unverified.`,
        contextWindow: null,
        interfaces: [LLM_IF_OAI_Chat],
        chatPrice: _freePrice,
      };
    })
    // table order, then new arrivals by id
    .sort((a, b) => (_knownOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (_knownOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
}
