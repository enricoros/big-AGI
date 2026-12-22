import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { wireBasetenListOutputSchema, type WireBasetenModel } from '../wiretypes/baseten.wiretypes';


/* <lineup>
 * DeepSeek     V4 Flash 0731, V4 Pro 0813; V4.1 Flash -> 1017 -> 1214              Fast: every V4.1 Flash
 * Kimi         K3, K3.1 Pro
 * GLM          5.2 -> 5.3 -> 5.4; 5.3 Flash                                        Fast: 5.2, 5.3
 * Nemotron     3 Ultra 550B, 3.5 Super VL 120B
 * Others       gpt-oss-120b, Muse Spark Open, Reflection Beam 1.0
 *
 * GLM 5.2      reads images here (prompt tokens scale with pixels), unlike Together and Fireworks, which serve it text-only
 * Beam 1.0     every earlier assistant message must carry its reasoning_content: missing or '' is a 400, unless
 *              chat_template_kwargs.allow_missing_thinking is true: openai.chatCompletions.ts sends both
 * </lineup> */

/* <upkeep>
 * sources    inference.baseten.co/v1/models. docs.baseten.co/inference/model-apis/reasoning lists effort levels, more and
 *            fewer than are real: measure each. docs.baseten.co/inference/model-apis/deprecation.md has the shutdown dates
 * keys       BASETEN_API_KEY
 * list       authoritative for names, prices, cache reads, context and output caps, features and modalities, checked against
 *            live requests. It under-reports reasoning_effort (listed on 1 of 11 models that honored it), and 'created' is
 *            the catalog date: levels and release dates are in _basetenCurated, and an id missing there gets neither
 * </upkeep> */


export function basetenHeuristic(hostname: string): boolean {
  // deliberately narrow: dedicated deployments (model-*.api.baseten.co) have a different API shape
  return hostname.includes('inference.baseten.co');
}


type _BasetenCurated = {
  pubDate?: ModelDescriptionSchema['pubDate'];    // the model's release, not the listing's 'created'
  parameterSpecs?: ModelDescriptionSchema['parameterSpecs'];
};

// Every spec is sent as `reasoning_effort`. llmVndOaiEffort where the ladder has OpenAI-only levels (medium, xhigh),
// llmVndMiscEffort for the none/low/high/max families, as the deepseek, moonshot and fireworks files do, for the same UI.
// Ladders measured by reasoning_tokens and reasoning_content length, a few runs per level:
// - GLM-5.2 and -Fast: 'none' is off; 'low' is taken and is no lower level (on -Fast low ~= max > high)
// - GLM-5.3, -Flash and GLM-5.4 take any value and honor low < high < max: 'none' still thinks, about as 'low', and 'medium' = 'high'.
//   The documented low|high|max is kept. On GLM-5.4 unset = 'high' and 'xhigh' = 'max'
// - DeepSeek and Kimi K3: 'none' is off (no reasoning_content), low/high/max are real levels, as documented. Flash-0731 is
//   also off on 'minimal' and honors 'xhigh': the family ladder is kept. V4.1-Flash-1017, 2 runs per level: 'none' is off;
//   -Fast is deterministic at temperature 0 and splits low < high = default = medium = xhigh < max; on the standard id the
//   noise exceeds the low/high gap on its short traces, and so it does on -1214-Fast, where 'max' is ~1.5x 'high'
// - Beam always thinks: 'none' = 'minimal' (~2.0K tokens) < 'low' (~3.5K) < 'medium' = 'high' = 'max' (~6K)
// - gpt-oss-120b: documented none..max, measured none ~= minimal ~= low (~0.45K chars) < medium (~0.73K) < high = xhigh = max
//   (~1.3-1.9K): only its own low|medium|high are real
const _PS_MiscEffortFull: ModelDescriptionSchema['parameterSpecs'] = [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'low', 'high', 'max'] }];
const _PS_GlmEffort52: ModelDescriptionSchema['parameterSpecs'] = [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'high', 'max'] }];
const _PS_GlmEffort53: ModelDescriptionSchema['parameterSpecs'] = [{ paramId: 'llmVndMiscEffort', enumValues: ['low', 'high', 'max'] }];

// Shutdown on 2026-12-23, 5 PM PT: V4.1-Flash, V4.1-Flash-Fast, V4-Flash-0731, GLM-5.2-Fast, Nemotron-3-Ultra. Then delete their rows
const _basetenCurated: Record<string, _BasetenCurated> = {
  'deepseek-ai/DeepSeek-V4.1-Flash-1214': { pubDate: '20261214', parameterSpecs: _PS_MiscEffortFull }, // same card as -1017; 'none' is off (0 reasoning tokens)
  'deepseek-ai/DeepSeek-V4.1-Flash-1214-Fast': { pubDate: '20261214', parameterSpecs: _PS_MiscEffortFull },
  'deepseek-ai/DeepSeek-V4.1-Flash-1017': { pubDate: '20261017', parameterSpecs: _PS_MiscEffortFull }, // post-training update of V4.1-Flash, same card
  'deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast': { pubDate: '20261017', parameterSpecs: _PS_MiscEffortFull }, // same weights and precision as -1017; reads images, and its usage counts no image tokens
  'deepseek-ai/DeepSeek-V4.1-Flash': { pubDate: '20260910', parameterSpecs: _PS_MiscEffortFull }, // still the 0910 weights (hugging_face_id unchanged)
  'deepseek-ai/DeepSeek-V4.1-Flash-Fast': { pubDate: '20260910', parameterSpecs: _PS_MiscEffortFull }, // answers as 'DeepSeek-V4.1-Flash-1017-Fast': the -1017 weights
  'deepseek-ai/DeepSeek-V4-Flash-0731': { pubDate: '20260731', parameterSpecs: _PS_MiscEffortFull },
  'deepseek-ai/DeepSeek-V4-Pro-0813': { pubDate: '20260813', parameterSpecs: _PS_MiscEffortFull },
  'meta-models/muse-spark-open': { pubDate: '20261015', parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high', 'xhigh'] }] }, // always reasons: 'none'/'minimal' run at low
  'moonshotai/Kimi-K3.1-Pro': { pubDate: '20261023', parameterSpecs: _PS_MiscEffortFull }, // 'none' is off; minimal = low, medium = high, xhigh = max = default
  'moonshotai/Kimi-K3': { pubDate: '20260716', parameterSpecs: _PS_MiscEffortFull },
  'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B': { pubDate: '20261015', parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] }] }, // off by default; any value but 'none' turns it on, one depth
  'nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B': { pubDate: '20260604', parameterSpecs: [{ paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] }] }, // off by default; any value but 'none' turns it on, one depth
  'openai/gpt-oss-120b': { pubDate: '20250805', parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] }] },
  'reflection/Beam-1.0': { pubDate: '20261016', parameterSpecs: [{ paramId: 'llmVndOaiEffort', enumValues: ['minimal', 'low', 'high'] }] },
  'zai-org/GLM-5.2': { pubDate: '20260616', parameterSpecs: _PS_GlmEffort52 },
  'zai-org/GLM-5.2-Fast': { pubDate: '20260616', parameterSpecs: _PS_GlmEffort52 },
  'zai-org/GLM-5.4': { pubDate: '20261123', parameterSpecs: _PS_GlmEffort53 }, // = zai.models.ts 'glm-5.4'
  'zai-org/GLM-5.3': { pubDate: '20260814', parameterSpecs: _PS_GlmEffort53 },
  'zai-org/GLM-5.3-Fast': { pubDate: '20260814', parameterSpecs: _PS_GlmEffort53 },
  'zai-org/GLM-5.3-Flash': { pubDate: '20260825', parameterSpecs: _PS_GlmEffort53 },
};


export function basetenModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  return wireBasetenListOutputSchema.parse(wireModels).data

    // text output; a row that declares no output modalities stays
    .filter((model: WireBasetenModel) => !model.output_modalities || model.output_modalities.includes('text'))

    // decision models are listed with text output, but chat completions 404 on them: they answer on the System One API
    .filter((model: WireBasetenModel) => !model.id.startsWith('decision-models/'))

    .map((model: WireBasetenModel): ModelDescriptionSchema => {

      const curated = _basetenCurated[model.id];

      const features = model.supported_features || [];
      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (model.input_modalities?.includes('image'))
        interfaces.push(LLM_IF_OAI_Vision);
      if (features.includes('tools'))
        interfaces.push(LLM_IF_OAI_Fn);
      if (features.includes('reasoning') || curated?.parameterSpecs)
        interfaces.push(LLM_IF_OAI_Reasoning);
      // json_mode and structured_outputs are on every row; LLM_IF_OAI_Json is suspended, not emitted

      // per-token dollar strings to $/M, rounded off the float noise of parseFloat * 1e6
      const perM = (perToken: string | null | undefined) => Math.round(parseFloat(perToken ?? '') * 1_000_000 * 1e6) / 1e6;
      const inputPriceM = perM(model.pricing?.prompt);
      const outputPriceM = perM(model.pricing?.completion);
      const cacheReadM = perM(model.pricing?.input_cache_read);
      const chatPrice: ModelDescriptionSchema['chatPrice'] = (Number.isFinite(inputPriceM) && Number.isFinite(outputPriceM)) ? {
        input: inputPriceM,
        output: outputPriceM,
        ...(Number.isFinite(cacheReadM) && cacheReadM > 0 ? { cache: { read: cacheReadM } } : {}),
      } : undefined;

      const description = [
        model.description || '',
        model.quantization ? `Served ${model.quantization.toUpperCase()}-quantized.` : '',
      ].filter(Boolean).join(' ');

      return {
        id: model.id,
        label: model.name || model.id,
        created: model.created || 0,
        updated: model.created || 0,
        description,
        contextWindow: model.context_length || null,
        interfaces,
        ...(curated?.parameterSpecs ? { parameterSpecs: curated.parameterSpecs } : {}),
        ...(model.max_completion_tokens ? { maxCompletionTokens: model.max_completion_tokens } : {}),
        ...(chatPrice ? { chatPrice } : {}),
        ...(curated?.pubDate ? { pubDate: curated.pubDate } : {}),
      };
    })

    // creator ascending, newest first within
    .sort((a, b) => {
      const aCreator = a.id.split('/')[0];
      const bCreator = b.id.split('/')[0];
      return aCreator.localeCompare(bCreator) || (b.created || 0) - (a.created || 0);
    });
}
