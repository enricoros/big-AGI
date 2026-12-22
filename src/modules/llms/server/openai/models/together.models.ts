import { LLM_IF_OAI_Chat, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';

// --- TogetherAI Model ID inference (auto-derived from _knownTogetherAIChatModels) ---
export type LlmsTogetherAIModelId = typeof _knownTogetherAIChatModels[number]['idPrefix'];
import { wireTogetherAIListOutputSchema } from '../wiretypes/togetherai.wiretypes';


/* <upkeep>
 * sources    docs.together.ai/docs/serverless-models: the ids that serve, and their prices ('Free' included). It misses ids
 *            that answer: a 1-token probe wins. docs/changelog and docs/deprecations date arrivals and removals. All
 *            three also answer as .md
 * keys       TOGETHERAI_API_KEY
 * list       GET /v1/models: one array, parsed whole (togetherai.wiretypes.ts). We curate no rows. type 'chat' is listed,
 *            'language' (base models) is not. No modality field, nothing that tells serverless from dedicated. Prices are
 *            taken as $/1M as they are. `created` is no release date: a new id needs one in _togetherEditorialPubDates
 * alive      1 token. A retired id can stay listed and priced, and 404s 'Model not found', as an unknown id does, or 400s
 *            'all configured deployments are stopped' or 'no deployments configured for routing'
 * probe      vision at 3 image sizes: a vision endpoint's prompt_tokens grow with the pixels; a text-only one 400s ('is not
 *            a multimodal model', 'Multimodal processing failed') or adds a flat placeholder cost (gpt-oss +0,
 *            Qwen2.5-7B-Turbo +6). Gemma's encoder is flat at ~+256 and sees. Confirm with a color question, and the family
 *            on OpenRouter and Fireworks, which publish modalities. config.chat_template is no sign: GLM-5.2's takes images,
 *            and Together serves it text-only
 * remove     a dead id goes in _togetherAIRetiredIds. Membership rotates both ways: probe them all, whatever their age
 * traps      Cloudflare 403s Python's User-Agent (error 1010): send a curl-like one. Qwen3.6-Plus, 3.7-Plus, 3.7-Max,
 *            3.8-Flash and Qwen4-Max are proxied to Alibaba: 403 until the org opts in at api.together.ai/settings/privacy,
 *            and off the listing our key gets. docs/deprecations removes them on 2027-01-04
 * followers  pubDates marked `= <file> '<id>'` follow the creator's file; fireworksai.models.ts copies one of ours
 * </upkeep> */


const _knownTogetherAIChatModels = llmsDefineManualMappings([]);

const _togetherAllowTypes = [
  'chat',
];

const _togetherAIDenyList: string[] = [
  'devuser/test',
  'test-lora',
  'test/test',
  'together/Tev1-', // single-letter decision classifier, not a chat model
];

// Retired from serverless but still priced, so the 0/0 rule below misses them, and no field of the list tells: exact ids.
// Accepted: a user with a dedicated endpoint for one of these ids no longer sees it
const _togetherAIRetiredIds = new Set<string>([
  // zai-org
  'zai-org/GLM-5.1',
  'zai-org/GLM-5',
  'zai-org/GLM-4.7',
  'zai-org/GLM-4.6',
  'zai-org/GLM-4.5-Air-FP8',
  // Qwen
  'Qwen/QwQ-32B',
  'Qwen/Qwen2-1.5B-Instruct',
  'Qwen/Qwen2-72B-Instruct',
  'Qwen/Qwen2-VL-72B-Instruct',
  'Qwen/Qwen2.5-14B-Instruct',
  'Qwen/Qwen2.5-72B-Instruct',
  'Qwen/Qwen2.5-72B-Instruct-Turbo',
  'Qwen/Qwen2.5-7B-Instruct-Turbo',
  'Qwen/Qwen2.5-Coder-32B-Instruct',
  'Qwen/Qwen2.5-VL-72B-Instruct',
  'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8',
  'Qwen/Qwen3-Coder-Next-FP8',
  'Qwen/Qwen3-Next-80B-A3B-Instruct',
  'Qwen/Qwen3-Next-80B-A3B-Thinking',
  'Qwen/Qwen3-VL-32B-Instruct',
  'Qwen/Qwen3-VL-8B-Instruct',
  'Qwen/Qwen3.5-397B-A17B',
  // meta-llama
  'meta-llama/Llama-3-8b-chat-hf',
  'meta-llama/Llama-3.1-405B-Instruct',
  'meta-llama/Llama-3.2-1B-Instruct',
  'meta-llama/Llama-3.2-3B-Instruct',
  'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  'meta-llama/Llama-4-Scout-17B-16E-Instruct',
  'meta-llama/Meta-Llama-3-70B-Instruct-Turbo',
  'meta-llama/Meta-Llama-3-8B-Instruct',
  'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo',
  'meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo',
  // deepseek-ai
  'deepseek-ai/DeepSeek-R1-0528',
  'deepseek-ai/DeepSeek-R1-Distill-Llama-70B',
  'deepseek-ai/DeepSeek-R1-Distill-Qwen-1.5B',
  'deepseek-ai/DeepSeek-R1-Distill-Qwen-14B',
  'deepseek-ai/DeepSeek-V3.1',
  'deepseek-ai/deepseek-coder-33b-instruct',
  // mistralai
  'mistralai/Ministral-3-14B-Instruct-2512',
  'mistralai/Mistral-7B-Instruct-v0.1',
  'mistralai/Mistral-7B-Instruct-v0.3',
  'mistralai/Mistral-Small-24B-Instruct-2501',
  'mistralai/Mixtral-8x7B-Instruct-v0.1',
  // others
  'MiniMaxAI/MiniMax-M2.7',
  'NousResearch/Nous-Hermes-2-Mixtral-8x7B-DPO',
  'arcee-ai/trinity-mini',
  'google/gemma-2-27b-it',
  'google/gemma-4-31B-it',
  'moonshotai/Kimi-K2.5-fp4',
  'moonshotai/Kimi-K2.6',
  'moonshotai/Kimi-K2.7-Code',
  'nvidia/Llama-3.1-Nemotron-70B-Instruct-HF',
  'nvidia/nemotron-3-ultra-550b-a55b',
  'nvidia/NVIDIA-Nemotron-Nano-9B-v2',
  'openai/gpt-oss-20b',
]);

// Vision (image input) by id, on the lowercased id: the explicit '-vision'/'-vl' tags, plus families that read images in
// every served variant, each probed (see <upkeep>). Under-detect: a false positive lets the composer attach images that the
// endpoint rejects
const _togetherVisionMatches: readonly (string | RegExp)[] = [
  'vision', '-vl', 'llava', 'pixtral', // explicitly tagged
  'llama-4', // Llama 4 Scout/Maverick
  'kimi-k2.6', 'kimi-k2.7', 'kimi-k3', // Moonshot: native visual understanding from K2.6 on
  'inkling', // Thinking Machines: text + image + audio
  'glimpse', // Elorian visual reasoning model
  /\/hy4$/, // Tencent Hy4: scaling (39 -> 1089 prompt tokens) + color check; Hy4-preview is text-only
  'minimax-m3', // MiniMax: M3 and M3.1 Flash (M2.x accept an image part and drop it)
  'muse-glimmer', 'muse-spark-open', // Meta Muse open weights: Spark Open scaling (156 -> 1516 prompt tokens) + color check
  'bonsai-27b', // PrismML Bonsai: low-bit build of the multimodal Qwen3.6-27B
  'molmo', // AI2 vision-language
  'gemma-4', // probed; see gemini.models.ts
  'gemma-3n', // Gemma 3n E2B/E4B are multimodal
  /gemma-3-(4b|12b|27b)/, // Gemma 3 4B+ are multimodal (1B/270M are text-only)
  /qwen3\.[56]-/, 'qwen3.7-plus', // Qwen 3.5/3.6 (all variants) and 3.7-Plus take image (3.7-Max does not)
  'qwen4-max', // = alibaba.models.ts 'qwen4-max' (image + video); proxied to Alibaba like the Qwen3.x Plus rows, so not probed here
  'qwen3.8-flash', // scaling (123 -> 843 prompt tokens) + color check; NOT all of qwen3.8: Together's Qwen3.8-2.4T-A95B is a text-only NVFP4 quant ('is not a multimodal model'), unlike Fireworks' serving of the same weights
  /glm-\d[\d.]*v\b/, // Z.ai vision line (GLM-4.5V, GLM-5V)
  /\/step-5$/, // StepFun Step 5: scaling (191 -> 524 prompt tokens) + color check
  'glm-5.3-flash', // multimodal Flash base, scaling + color check (the glm-5.3 text flagship rejects images), see zai.models.ts
  'deepseek-v4.1-flash', // natively multimodal, in every build (1017, 1214) and tier (-fast, -spot); flat +186/image up to 512px, +654 at 1024px, color check passes
  '-omni', // omni-modal (Nemotron 3 Nano Omni)
  '-ocr', // OCR models are image-in by definition
];

// Release dates by Together id, the only pubDates of this host: Together's 'created' is the endpoint record's date, re-stamped
// on redeploys and 0 on some new ids (kb/modules/LLM-editorial-pubdate.md), so it only places a model in the list. A date
// is the publisher's, as in its own file where we have one. Keys of retired ids stay: a deleted date must be re-researched
const _togetherEditorialPubDates: Record<string, string> = {
  'openai/gpt-oss-120b': '20250805', // = groq.models.ts / cerebras.models.ts 'gpt-oss-120b'
  'openai/gpt-oss-20b': '20250805',
  'Qwen/Qwen3.5-9B': '20260302', // HF public date (no alibaba.models.ts id)
  'google/gemma-4-31B-it': '20260402', // = gemini.models.ts 'models/gemma-4-31b-it'
  'Qwen/Qwen3.6-Plus': '20260402', // = alibaba.models.ts 'qwen3.6-plus'
  'moonshotai/Kimi-K2.6': '20260420', // = moonshot.models.ts 'kimi-k2.6'
  'deepseek-ai/DeepSeek-V4-Pro': '20260424', // = deepseek.models.ts 'deepseek-v4-pro' (undated id = the 0424 launch weights)
  'MiniMaxAI/MiniMax-M3': '20260601',
  'Qwen/Qwen3.7-Plus': '20260601', // = alibaba.models.ts 'qwen3.7-plus'
  'nvidia/nemotron-3-ultra-550b-a55b': '20260604', // = nvidianim.models.ts (NVIDIA HF card: 'Release Date: 06/04/2026 via Hugging Face')
  'moonshotai/Kimi-K2.7-Code': '20260612',
  'zai-org/GLM-5.2': '20260616', // = zai.models.ts 'glm-5.2'
  'zai-org/GLM-5.2-FP8': '20260616', // dedicated-only quant of the above (0/0-priced, no serverless row)
  'Qwen/Qwen3.7-Max': '20260622', // = alibaba.models.ts 'qwen3.7-max'
  'Prism-ML/Ternary-Bonsai-27B': '20260714', // PrismML announcement (prismml.com/news/bonsai-27b)
  'thinkingmachines/Inkling': '20260714',
  'moonshotai/Kimi-K3': '20260716', // = moonshot.models.ts 'kimi-k3'
  'thinkingmachines/Inkling-Small': '20260730', // no publisher catalog: OpenRouter listing date (HF repo 2026-07-27)
  'deepseek-ai/DeepSeek-V4-Flash-0731': '20260731',
  'meta-models/Muse-Glimmer-30B': '20260810', // Meta announcement (HF repo 2026-08-09)
  'Qwen/Qwen3.8-2.4T-A95B': '20260812', // = alibaba.models.ts 'qwen3.8-2.4t-a95b'
  'deepseek-ai/DeepSeek-V4-Pro-0813': '20260813', // 0813 GA weights, unlike the undated id above
  'zai-org/GLM-5.3': '20260814', // = zai.models.ts 'glm-5.3'
  'zai-org/GLM-5.3-FP8': '20260814', // dedicated-only quant of the above (0/0-priced, no serverless row)
  'zai-org/GLM-5.3-Flash': '20260825', // = zai.models.ts 'glm-5.3-flash' (HF weights 2026-08-25)
  'Qwen/Qwen3.8-Flash': '20260826', // = alibaba.models.ts 'qwen3.8-flash'
  'deepseek-ai/DeepSeek-V4.1-Flash': '20260910', // V4.1 GA, the first build
  'meta-models/Muse-Spark-Open-816B-A42B': '20261015', // = metaai.models.ts 'muse-spark-open'
  'nvidia/NVIDIA-Nemotron-3.5-Super-VL': '20261015', // NVIDIA launch + OpenRouter slug (HF repos pre-staged 10-12)
  'reflection/Beam-1.0-501B-A23B': '20261016', // weights public + OpenRouter slug (announced 10-05, signup-only early access)
  'deepseek-ai/DeepSeek-V4.1-Flash-1017': '20261017', // HF weights + OpenRouter slug; post-training update of V4.1-Flash
  'deepseek-ai/DeepSeek-V4.1-Flash-1017-fast': '20261017', // tiers of the above, at other prices
  'deepseek-ai/DeepSeek-V4.1-Flash-1017-spot': '20261017',
  'MiniMaxAI/MiniMax-M3.1-Flash': '20261019', // = minimax.models.ts 'MiniMax-M3.1-Flash'
  'moonshotai/Kimi-K3.1-Pro': '20261023', // = moonshot.models.ts 'kimi-k3.1-pro'
  'elorian-labs/glimpse-1.0': '20261017', // no publisher catalog: OpenRouter listing date
  'ricursive-ai/Ripple-65B-Preview': '20261104', // no publisher catalog: OpenRouter listing date
  'thinkingmachines/Inkling-2-Small': '20261109', // no publisher catalog: OpenRouter listing date (HF repo 2026-11-04)
  'tencent/Hy4': '20261104', // no publisher catalog: OpenRouter listing date (HF repo 2026-10-29)
  'Qwen/Qwen4-Max': '20261116', // = alibaba.models.ts 'qwen4-max'
  'stepfun-ai/Step-5': '20261130', // no publisher catalog: OpenRouter listing date (no public HF repo)
  'deepseek-ai/DeepSeek-V4.1-Flash-1214': '20261214', // = deepseek.models.ts 'deepseek-flash', whose build this is
  'deepseek-ai/DeepSeek-V4.1-Flash-1214-fast': '20261214', // tiers of the above, at other prices
  'deepseek-ai/DeepSeek-V4.1-Flash-1214-spot': '20261214',
};

/** 'YYYYMMDD' -> Unix epoch seconds (UTC midnight), 0 when absent - for list placement only */
function _pubDateEpoch(pubDate?: string): number {
  return pubDate ? Date.UTC(+pubDate.slice(0, 4), +pubDate.slice(4, 6) - 1, +pubDate.slice(6, 8)) / 1000 : 0;
}

export function togetherAIModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {

  function togetherAIModelsSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
    if (a.hidden && !b.hidden)
      return 1;
    if (!a.hidden && b.hidden)
      return -1;
    // sort by endpoint date, falling back to the editorial date (rescues created:0 endpoints)
    const aDate = a.created || _pubDateEpoch(a.pubDate);
    const bDate = b.created || _pubDateEpoch(b.pubDate);
    if (aDate !== bDate)
      return bDate - aDate;
    return a.id.localeCompare(b.id);
  }

  return wireTogetherAIListOutputSchema
    .parse(wireModels)

    .filter((model) => {
      // filter-out models that don't even have the type
      if (!model.type)
        return false;

      // filter-out non-llms
      if (!_togetherAllowTypes.includes(model.type))
        return false;

      // NOTE: do not filter on `running` - it is false on every row, serverless ones included

      // filter-out retired-but-still-priced ids
      if (_togetherAIRetiredIds.has(model.id))
        return false;

      // filter-out deny list (testing models mainly)
      return !_togetherAIDenyList.some(prefix => model.id.includes(prefix));
    })

    .map((model): ModelDescriptionSchema => {

      // heuristics for names
      const label = model.display_name || model.id.replaceAll('/', ' · ').replaceAll(/[_-]/g, ' ');
      const description = `${model.organization || 'Together AI'} ${model.type} model. ${model.link || ''}`;
      // no '[?]' marker: API-characterized (`type` filter above) - see llmsLabelUncurated
      const contextWindow = model.context_length || null;
      // pricing: input/output 0/0 means not serverless-priced (dedicated or LoRA-only endpoints), NOT free; Together's free
      // tier has '-Free' id suffixes, which are free. Prism-ML/Ternary-Bonsai-27B is 0/0 yet serverless and 'Free' on
      // docs/serverless-models: it shows with no price rather than as free
      let chatPrice: ModelDescriptionSchema['chatPrice'] | undefined = undefined;
      if (typeof model.pricing?.input === 'number' && typeof model.pricing?.output === 'number') {
        const { input, output, cached_input } = model.pricing;
        if (input > 0 || output > 0 || model.id.endsWith('-Free'))
          chatPrice = {
            input,
            ...(!!cached_input && cached_input > 0 && cached_input < input && { cache: { read: cached_input } }),
            output,
          };
      }
      const interfaces = [LLM_IF_OAI_Chat];
      // vision detection by id string, see _togetherVisionMatches
      const lcId = model.id.toLowerCase();
      if (_togetherVisionMatches.some(match => typeof match === 'string' ? lcId.includes(match) : match.test(lcId)))
        interfaces.push(LLM_IF_OAI_Vision);

      const md = fromManualMapping(_knownTogetherAIChatModels, model.id, model.created, undefined, {
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        interfaces,
        chatPrice,
        hidden: false,
      });

      // pubDate: editorial only - 'created' is endpoint churn, see _togetherEditorialPubDates above
      if (md.pubDate === undefined && _togetherEditorialPubDates[model.id])
        md.pubDate = _togetherEditorialPubDates[model.id];

      return md;
    })

    .sort(togetherAIModelsSort);
}
