/**
 * Bedrock model definitions: the three listings of a region, fused into one.
 *
 * Ids: 'anthropic.claude-opus-4-6-v1' is a foundation model, 'us.' and 'global.' before it make an inference profile of it.
 * APIs: Anthropic goes through Invoke, profiles and foundation models through Converse, what Mantle lists through its OpenAI routes.
 */

/* <upkeep>
 * sources    docs.aws.amazon.com/bedrock/latest/userguide/: model-cards.html, one card per model with sizes, routes, ids and prices;
 *            doc-history.html; model-lifecycle-legacy.html for the ends of life
 * prices     pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<offer>/current/<region>/index.json, public: AmazonBedrock, and
 *            AmazonBedrockFoundationModels for Claude and GPT. 'global_standard' is the rate of global. profiles, 'standard' of the
 *            rest. Kimi K3.1 and GLM 5.3 and 5.4 are missing there: aws.amazon.com/bedrock/pricing or their cards
 * keys       BEDROCK_BEARER_TOKEN, or BEDROCK_ACCESS_KEY_ID and BEDROCK_SECRET_ACCESS_KEY. Not enabled: every Claude above 4.6,
 *            GPT-5.4 and up, Grok and GLM 5.3 and 5.4 profiles
 * list       GET bedrock.<region>.amazonaws.com/foundation-models and /inference-profiles, bedrock-mantle.<region>.api.aws/v1/models.
 *            They differ by region: us-west-2 has more. Listed is not callable, and inferenceAPIsSupported claims Converse for
 *            models that refuse it. converse.additionalRequestFieldsSchema has the effort levels, not always the ones of the card
 * alive      1 token. 403 'not available for this account' means that the model exists; 404 'marked by provider as Legacy' that
 *            only accounts which used it in the last 30 days can call it
 * probe      Mantle has two Responses paths: '/openai/v1/responses' answers where '/v1/responses' refuses or hangs. It ignores
 *            unknown fields, and echoes effort levels that the model does not honor
 * followers  Auto picks; Claude rows come from anthropic.models.ts (llmBedrockFindAnthropicModel), GPT ones follow openai.models.ts
 * </upkeep> */

import * as z from 'zod/v4';

import type { ModelDescriptionSchema } from '../llm.server.types';

import { llmsAntInjectVariants, llmBedrockFindAnthropicModel, llmBedrockStripAnthropicMDS } from '../anthropic/anthropic.models';
import { LLM_IF_ANT_PromptCaching, LLM_IF_NoTemperature, LLM_IF_HOTFIX_Sys0ToUsr0, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_Outputs_Audio, LLM_IF_Outputs_Image } from '~/common/stores/llms/llms.types';
import { DModelParameterSpecAny } from '~/common/stores/llms/llms.parameters';


// --- Suppression Rules ---

const SKIP_FM_ID_CONTAINS = ['rerank', 'sonic', 'pegasus']; // speech-to-speech and video analysis: listed with text in and out, but Converse 400s "doesn't support the model"
const SKIP_IP_ID_STARTSWITH = ['stability.'];
const SKIP_MANTLE_TOOLS_IDS = ['writer.palmyra-vision-7b']; // 400s: '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set'
const SYS0_TO_USR0_IDS = ['writer.palmyra-vision-7b']; // 400s on a system message and on two user messages in a row; the adapter merges the moved system text into the first user message
const NO_TEMPERATURE_ID_PREFIXES = [ // 400s, e.g. on Converse: "This model doesn't support the temperature field"
  'moonshotai.kimi-k3', // K3, K3.1 - same as on the Moonshot vendor
  'amazon.ergo', // Ergo 1.0, also 400s on topP
  'openai.gpt-5', 'openai.gpt-6', // as on the OpenAI vendor; not verified here, for lack of access
];

// --- Prices ---

type _ChatPrice = NonNullable<ModelDescriptionSchema['chatPrice']>;

// AWS charges 10% over the global. rate on every other id (us., eu., ... and in-region), at the same rates in every region we compared
const REGIONAL_PRICE_MULTIPLIER = 1.1;
const NO_REGIONAL_MARKUP_ID_PREFIXES = ['anthropic.claude-opus-4-1-']; // sold before global. profiles existed

/** The rate of a model id, from its global. rate */
function _priceForId(globalPrice: _ChatPrice, modelId: string): _ChatPrice {
  if (modelId.startsWith('global.') || NO_REGIONAL_MARKUP_ID_PREFIXES.some(p => _stripRegionPrefix(modelId).startsWith(p)))
    return globalPrice;
  const scale = (price: number) => Math.round(price * REGIONAL_PRICE_MULTIPLIER * 1e6) / 1e6; // without float noise
  const regional = <T extends _ChatPrice['input']>(price: T): T =>
    (typeof price === 'number' ? scale(price) : Array.isArray(price) ? price.map(t => typeof t.price === 'number' ? { ...t, price: scale(t.price) } : t) : price) as T;
  const { input, output, cache } = globalPrice;
  return {
    ...globalPrice,
    input: regional(input),
    output: regional(output),
    ...(cache && { cache: { ...cache, read: regional(cache.read), ...(cache.write !== undefined && { write: regional(cache.write) }) } }),
  };
}

/** GPT rates: above 272K of input the whole request bills at 2x input and cache, 1.5x output */
function _gptPrice(input: number, output: number, cacheRead: number, cacheWrite?: number): _ChatPrice {
  const tiers = (price: number, longMultiplier: number) => [{ upTo: 272000, price }, { upTo: null, price: price * longMultiplier }];
  return {
    input: tiers(input, 2),
    output: tiers(output, 1.5),
    cache: { read: tiers(cacheRead, 2), ...(cacheWrite !== undefined && { write: tiers(cacheWrite, 2) }) },
  };
}


// Models that the listings miss or describe wrong, with the sizes of their AWS card, else of their creator.
// - `api: 'responses'`: Mantle serves it on '/openai/v1/responses' only, Chat Completions 400s. Such an entry wins over the
//   foundation-model listing, which has GPT-5.4 and up as 131K Chat Completions models without reasoning
// - The us./global. profiles of an id take label, sizes and capabilities from here too. They go through Converse, as Mantle serves
//   no geo or global ids
// - A dated id ('openai.gpt-5.4-2026-03-05') takes its alias's entry, labeled with its date and hidden: the alias carries the profiles
// - GPT output is 128000, OpenAI's own limit, where cards say "N/A", 130,000 or 131,072. gpt-oss takes 128000 here, although its cards say 16K
// - `price` is the global. rate, for the models that have global. profiles. The rates of the others change with the region, which
//   this file does not know. `noGlobalPrice`: AWS lists no rate for the global. profile, so it gets none
// - `hidden` with `api: 'responses'`: Grok on Mantle works, but a chat that moves between it and OpenAI fails. Both keep encrypted
//   reasoning in the `openai` namespace: OpenAI 400s on Grok's, Grok 4.6 on OpenAI's. Show it once Mantle has its own namespace
// - Without `out` the output shares the context, with no lower limit
// - Table order is the display order within a provider (OpenAI: as on the OpenAI vendor)
const KNOWN_MANTLE_ONLY: Record<string, { label: string; ctx: number; out?: number; vision?: true; reasoning?: true; api?: 'responses'; price?: _ChatPrice; noGlobalPrice?: true; hidden?: true }> = {
  'amazon.ergo-1.0': { label: 'Amazon Ergo 1.0', ctx: 1000000, out: 131072, reasoning: true, price: { input: 1, output: 3, cache: { read: 0.03, write: 1.25 } } },
  'deepseek.v3.1': { label: 'DeepSeek V3.1', ctx: 131072, out: 8192 },
  // Gemma 4 thinks at effort 'high' only, which is not the default: no `reasoning`
  'google.gemma-4-31b': { label: 'Google Gemma 4 31B', ctx: 262144, vision: true, api: 'responses' },
  'google.gemma-4-26b-a4b': { label: 'Google Gemma 4 26B A4B', ctx: 262144, vision: true, api: 'responses' },
  'google.gemma-4-e2b': { label: 'Google Gemma 4 E2B', ctx: 131072, vision: true, api: 'responses' },
  'moonshotai.kimi-k3.1': { label: 'Moonshot AI Kimi K3.1 Pro Highspeed', ctx: 1048576, out: 131072, vision: true, reasoning: true, price: { input: 4, output: 20, cache: { read: 0.2, write: 5 } } }, // the Highspeed, per its card and price
  'moonshotai.kimi-k3': { label: 'Moonshot AI Kimi K3', ctx: 1048576, out: 128000, vision: true, reasoning: true, price: { input: 3, output: 15, cache: { read: 0.3, write: 3.75 } } },
  'moonshotai.kimi-k2-thinking': { label: 'Kimi K2 Thinking', ctx: 262144, out: 16384, reasoning: true },
  'openai.gpt-6.3-astra': { label: 'GPT-6.3 Astra', ctx: 1050000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(8, 40, 0.4, 10) },
  'openai.gpt-6.2-astra': { label: 'GPT-6.2 Astra', ctx: 1050000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(8, 40, 0.4, 10) },
  'openai.gpt-6.2-sol': { label: 'GPT-6.2 Sol', ctx: 1050000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(2, 10, 0.1, 2.5) },
  'openai.gpt-6-astra': { label: 'GPT-6 Astra', ctx: 1050000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(10, 50, 1, 12.5) },
  'openai.gpt-6.1-sol': { label: 'GPT-6.1 Sol', ctx: 1000000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(2, 10, 0.1, 2.5) },
  'openai.gpt-6.1-terra': { label: 'GPT-6.1 Terra', ctx: 1050000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(1, 5, 0.05, 1.25) },
  'openai.gpt-6-sol': { label: 'GPT-6 Sol', ctx: 1050000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(2, 10, 0.2, 2.5) },
  'openai.gpt-6-luna': { label: 'GPT-6 Luna', ctx: 1050000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(0.1, 0.5, 0.01, 0.125) },
  'openai.gpt-5.6-sol': { label: 'GPT-5.6 Sol', ctx: 1000000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(5, 30, 0.5, 6.25) },
  'openai.gpt-5.6-terra': { label: 'GPT-5.6 Terra', ctx: 1000000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(2, 12, 0.2, 2.5) },
  'openai.gpt-5.6-luna': { label: 'GPT-5.6 Luna', ctx: 1000000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(0.2, 1.2, 0.02, 0.25) },
  'openai.gpt-5.5': { label: 'GPT-5.5', ctx: 1000000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(5, 30, 0.5), noGlobalPrice: true },
  'openai.gpt-5.4': { label: 'GPT-5.4', ctx: 1000000, out: 128000, vision: true, reasoning: true, api: 'responses', price: _gptPrice(2.5, 15, 0.25), noGlobalPrice: true },
  'openai.gpt-oss-120b': { label: 'GPT-OSS 120B', ctx: 131072, out: 128000 },
  'openai.gpt-oss-20b': { label: 'GPT-OSS 20B', ctx: 131072, out: 128000 },
  'qwen.qwen3-32b': { label: 'Qwen3 32B', ctx: 131072, out: 16384 },
  'qwen.qwen3-235b-a22b-2507': { label: 'Qwen3 235B A22B', ctx: 131072, out: 16384 },
  'qwen.qwen3-coder-30b-a3b-instruct': { label: 'Qwen3 Coder 30B', ctx: 131072, out: 16384 },
  'qwen.qwen3-coder-480b-a35b-instruct': { label: 'Qwen3 Coder 480B', ctx: 131072, out: 16384 },
  'qwen.qwen3-next-80b-a3b-instruct': { label: 'Qwen3 Next 80B', ctx: 131072, out: 16384 },
  'qwen.qwen3-vl-235b-a22b-instruct': { label: 'Qwen3 VL 235B', ctx: 131072, out: 16384, vision: true },
  'xai.grok-4.7': { label: 'xAI Grok 4.7', ctx: 524288, vision: true, reasoning: true, price: { input: 2, output: 6, cache: { read: 0.5 } } },
  'xai.grok-4.6': { label: 'xAI Grok 4.6', ctx: 500000, vision: true, reasoning: true, api: 'responses', price: { input: 2, output: 6, cache: { read: 0.5 } }, hidden: true }, // Mantle: us-west-2 only
  'xai.grok-4.3': { label: 'xAI Grok 4.3', ctx: 1000000, vision: true, reasoning: true, api: 'responses', hidden: true },
  'zai.glm-5.4': { label: 'Z.AI GLM 5.4', ctx: 1048576, out: 131072, vision: true, reasoning: true, price: { input: 1.4, output: 4.4, cache: { read: 0.26, write: 1.75 } } },
  'zai.glm-5.3': { label: 'Z.AI GLM 5.3', ctx: 1048576, out: 131072, reasoning: true, price: { input: 1.68, output: 5.28, cache: { read: 0.312, write: 2.1 } } },
  'zai.glm-4.6': { label: 'GLM 4.6', ctx: 204800, out: 131072 },
} as const;


// --- Bedrock API Wire Types ---

/**
 * No `pubDate` from AWS: every date it lists is when the model came to Bedrock, later than the creator's release.
 * - ListFoundationModels modelLifecycle.startOfLifeTime: clustered by onboarding batch (18 unrelated models share 2025-12-02). Right
 *   only for Amazon's own models and day-1 launch partners. Read below for the sort, which wants the host's order
 * - ListInferenceProfiles createdAt: when the profile was provisioned, by region. updatedAt: housekeeping
 * - Mantle `created`: clustered too, and contradicts the date in the model's own id
 * - description.releaseDate: set on a couple of models
 * Anthropic rows inherit theirs from llmBedrockFindAnthropicModel. A "new" badge on Amazon models could use startOfLifeTime.
 */
export namespace BedrockWire_API_Models_List {

  // ListFoundationModels response

  const _FoundationModel_schema = z.object({
    modelId: z.string(),
    modelName: z.string(),
    providerName: z.enum(['AI21 Labs', 'Amazon', 'Anthropic', 'Cohere', 'DeepSeek', 'Google', 'Luma AI', 'Meta', 'MiniMax', 'Mistral AI', 'Moonshot AI', 'NVIDIA', 'OpenAI', 'Qwen', 'Stability AI', 'TwelveLabs', 'Writer', 'Z.AI']).or(z.string()),
    inputModalities: z.array(z.enum(['TEXT', 'IMAGE', 'EMBEDDING', 'VIDEO', 'SPEECH']).or(z.string())),
    outputModalities: z.array(z.enum(['TEXT', 'IMAGE', 'EMBEDDING', 'VIDEO', 'SPEECH']).or(z.string())),
    responseStreamingSupported: z.boolean().nullable().optional(),
    inferenceTypesSupported: z.array(z.enum(['ON_DEMAND', 'INFERENCE_PROFILE', 'PROVISIONED']).or(z.string())).optional(),
    modelLifecycle: z.object({
      // NOTE: AWS also sends publicExtendedAccessTime/legacyTime/endOfLifeTime, unused
      status: z.enum(['ACTIVE', 'LEGACY']).or(z.string()),
      startOfLifeTime: z.string().optional(), // ISO; a host-onboarding date, not a release date (see pubDate note above): sort order only
    }).optional(),
    // Converse API metadata (present on newer models, null on legacy)
    converse: z.object({
      // two meanings, one field - the serving stack decides which:
      //  - Amazon first-party: ceiling of the `maxTokens` inference param, i.e. max OUTPUT tokens. nova-pro
      //    reports 10000; maxTokens=10001 is rejected ("exceeds the model limit of 10000") while a 62,223-token
      //    prompt is accepted (context is 300K).
      //  - third-party (vLLM-served) fleet: the CONTEXT window, input+output counted against it. Requesting
      //    maxTokens == this value 400s with "This model's maximum context length is <same number> tokens"
      //    (voxtral-mini 32768, gemma-3 131072, glm-4.7 202752, palmyra-vision 4096, qwen3-coder-next 262144).
      //    Not always exact either: minimax-m2 publishes 409600 but the backend caps output at 196608.
      maxTokensMaximum: z.number().nullable().optional(),
      reasoningSupported: z.object({
        embedded: z.boolean(),
      }).nullable().optional(),
      systemRoleSupported: z.boolean().optional(),
      userImageTypesSupported: z.array(z.enum(['png', 'jpeg', 'gif', 'webp']).or(z.string())).optional(),
    }).nullable().optional(),
  });

  export const FoundationModelsResponse_schema = z.object({
    modelSummaries: z.array(_FoundationModel_schema),
  });

  // ListInferenceProfiles response

  const _InferenceProfile_schema = z.object({
    inferenceProfileId: z.string(),
    inferenceProfileName: z.string(),
    description: z.string().optional(),
    type: z.enum(['SYSTEM_DEFINED', 'APPLICATION']).or(z.string()),
    status: z.enum(['ACTIVE', 'LEGACY']).or(z.string()).optional(),
    models: z.array(z.object({
      modelArn: z.string().optional(),
    })).optional(),
  });

  export const InferenceProfilesResponse_schema = z.object({
    inferenceProfileSummaries: z.array(_InferenceProfile_schema),
    nextToken: z.string().optional().nullable(),
  });

  // ListMantleModels response (OpenAI-compatible /v1/models from Bedrock Mantle)

  export const MantleModelsResponse_schema = z.object({
    data: z.array(z.object({
      id: z.string(),
      object: z.string().optional(),
      created: z.number().optional(), // parsed but intentionally unused - Bedrock-onboarding date, not a release date (see pubDate note above)
      owned_by: z.string().optional(),
    })),
  });

}


// --- Model ID Helpers ---

const _REGION_PREFIX_RE = /^(us|eu|global|jp|apac|au|in|ca|us-gov)\./;

/** Strip region prefix (us., global., etc.) from a Bedrock model ID, returning a bedrockBaseId */
function _stripRegionPrefix(bedrockModelId: string): string {
  return bedrockModelId.replace(_REGION_PREFIX_RE, '');
}

/** Extract region prefix (us, global, etc.) or undefined if none */
function _extractRegionPrefix(bedrockModelId: string): string | undefined {
  return _REGION_PREFIX_RE.exec(bedrockModelId)?.[1];
}

/** Check if a Bedrock model ID is an Anthropic model */
function _seemsAnthropicBedrockModel(bedrockModelId: string): boolean {
  return _stripRegionPrefix(bedrockModelId).startsWith('anthropic.');
}


// --- Model Description Building ---

/**
 * Convert Bedrock model listings into ModelDescriptionSchema[].
 * Enriches known Anthropic models with hardcoded definitions.
 * Non-Anthropic models get basic descriptions with Converse API marker.
 */
export function bedrockModelsToDescriptions(
  foundationModels: z.infer<typeof BedrockWire_API_Models_List.FoundationModelsResponse_schema>,
  inferenceProfiles: z.infer<typeof BedrockWire_API_Models_List.InferenceProfilesResponse_schema>,
  mantleModels: z.infer<typeof BedrockWire_API_Models_List.MantleModelsResponse_schema>,
): ModelDescriptionSchema[] {

  // Get the IDs for the Mantle models
  const mantleModelIds = new Set(mantleModels.data.map(m => m.id));
  let remainingMantleModelIds = new Set(mantleModelIds); // to track which Mantle models are not matched to foundation/inference profiles

  // Collect unique model definitions from all sources
  const modelMap = new Map<string, {
    id: string;
    label: string;
    provider: string;
    hasMantle: boolean;
    isLegacy: boolean;
    isProfile: boolean;
    metadataOnly: boolean; // a base that is not served on demand: not a model of its own, it only describes its inference profiles
    onBedrockSince: string | undefined; // FM startOfLifeTime, profiles take their base's
    streaming: boolean;
    converseMaxTokens: number | null;
    // capabilities detected from FM metadata
    reasoning: boolean;
    inputImage: boolean;
    outputAudio: boolean;
    outputImage: boolean;
  }>();

  // Foundation Models
  const excludedFMIds = new Set<string>(); // non-chat FMs, so we can drop their inference profiles too
  for (const fm of foundationModels.modelSummaries) {
    const baseId = fm.modelId; // e.g. 'google.gemma-3-4b-it', 'moonshotai.kimi-k2.5'
    const hasMantle = mantleModelIds.has(baseId);

    // exclusion by pattern
    if (SKIP_FM_ID_CONTAINS.some(s => baseId.includes(s))) {
      excludedFMIds.add(baseId);
      continue;
    }

    // excludes non text->text, such as embedding, image gen, video gen, speech-only
    if (!fm.inputModalities?.includes('TEXT') || !fm.outputModalities?.includes('TEXT')) {
      excludedFMIds.add(baseId);
      continue;
    }

    // the listing is not filtered to on-demand: most profile bases are INFERENCE_PROFILE-only, and their profiles take label, limits and capabilities from here
    const metadataOnly = !(fm.inferenceTypesSupported?.includes('ON_DEMAND') ?? true);

    modelMap.set(baseId, {
      id: baseId,
      label: fm.modelName,
      provider: fm.providerName,
      hasMantle,
      isLegacy: fm.modelLifecycle?.status === 'LEGACY',
      isProfile: false,
      metadataOnly,
      onBedrockSince: fm.modelLifecycle?.startOfLifeTime,
      streaming: fm.responseStreamingSupported ?? true,
      converseMaxTokens: fm.converse?.maxTokensMaximum ?? null,
      reasoning: !!fm.converse?.reasoningSupported?.embedded,
      inputImage: fm.inputModalities?.includes('IMAGE') || !!fm.converse?.userImageTypesSupported?.length,
      outputAudio: fm.outputModalities?.includes('SPEECH') ?? false,
      outputImage: fm.outputModalities?.includes('IMAGE') ?? false,
    });

    // mark as used in mantle - except curated Responses models, described by the Mantle-only pass below
    if (!metadataOnly && hasMantle && !_isKnownMantleResponses(baseId))
      remainingMantleModelIds.delete(baseId);
  }

  // Inference Profiles - important to come AFTER the base models, so we can resolve some attributes, if needed
  for (const ip of inferenceProfiles.inferenceProfileSummaries) {
    // exclude legacy models
    if (ip.status && ip.status !== 'ACTIVE') continue;

    // denylist 'start..'
    const baseId = _stripRegionPrefix(ip.inferenceProfileId);
    if (SKIP_IP_ID_STARTSWITH.some(s => baseId.startsWith(s))) continue;

    // profiles carry no modalities of their own: inherit the FM's exclusion (e.g. cohere.embed-v4:0, twelvelabs.marengo-embed-*)
    if (excludedFMIds.has(baseId)) continue;

    const hasMantle = mantleModelIds.has(baseId);

    // check if there's a matching foundation model (not anthropic, we map them differently)
    const foundationMeta = modelMap.get(baseId);

    modelMap.set(ip.inferenceProfileId, {
      id: ip.inferenceProfileId,
      label: ip.inferenceProfileName + (foundationMeta || _seemsAnthropicBedrockModel(baseId) ? '' : ' [?]'), // Anthropic: labeled from our table, or marked by the 0-day path
      provider: foundationMeta?.provider ?? _extractProvider(ip.inferenceProfileId), // AWS's spelling ('Moonshot AI', 'Z.AI'), as on the base
      hasMantle: false, // Mantle serves no geo/global ids (404 "does not exist"): profiles go through Converse, even when the base id is on Mantle
      isLegacy: ip.status === 'LEGACY',
      isProfile: true,
      metadataOnly: false,
      onBedrockSince: foundationMeta?.onBedrockSince,
      streaming: foundationMeta?.streaming ?? true,
      // a base without on-demand serving reports its output cap there (openai.gpt-* 128000, writer.palmyra-x5 8192), which must not become the context
      converseMaxTokens: (!foundationMeta?.metadataOnly || foundationMeta.provider === 'Amazon') ? foundationMeta?.converseMaxTokens ?? null : null,
      reasoning: foundationMeta?.reasoning ?? false,
      inputImage: foundationMeta?.inputImage ?? false,
      outputAudio: foundationMeta?.outputAudio ?? false,
      outputImage: foundationMeta?.outputImage ?? false,
    });

    // mark as used in mantle (same curated exception as above)
    if (hasMantle && !_isKnownMantleResponses(baseId))
      remainingMantleModelIds.delete(baseId);
  }


  // Fuse foundationModels + inferenceProfiles into unified ModelDescriptionSchema definitions
  // - Anthropic models get enriched with hardcoded metadata, plus 0-day
  // - non-anthropic models get basic descriptions based on Bedrock metadata, plus mantle/converse markers

  // -> ModelDescriptionSchema[], with Anthropic thinking variants injected inline
  const descriptions: ModelDescriptionSchema[] = [];
  const onBedrockSince = new Map<string, string | undefined>(); // non-Anthropic id -> FM startOfLifeTime, for the sort
  const symbolMantle = ''; // '🐘'; 'Ⓜ️'
  const bedrockAPIAnthropic = { paramId: 'llmVndBedrockAPI', initialValue: 'invoke-anthropic' } as const satisfies DModelParameterSpecAny;
  const bedrockAPIConverse = { paramId: 'llmVndBedrockAPI', initialValue: 'converse' } as const satisfies DModelParameterSpecAny;
  const bedrockAPIMantle = { paramId: 'llmVndBedrockAPI', initialValue: 'mantle' } as const satisfies DModelParameterSpecAny;
  const bedrockAPIMantleResponses = { paramId: 'llmVndBedrockAPI', initialValue: 'mantle-responses' } as const satisfies DModelParameterSpecAny;
  for (const [modelId, modelMeta] of modelMap) {
    if (modelMeta.metadataOnly) continue;
    if (_seemsAnthropicBedrockModel(modelId)) {

      // Anthropic models
      const antModel = llmBedrockFindAnthropicModel(_stripRegionPrefix(modelId));

      // Known Anthropic: enrich with hardcoded definitions + inject thinking variants
      if (antModel) {
        for (const variant of llmsAntInjectVariants([], antModel))
          descriptions.push(llmBedrockStripAnthropicMDS({ // Filter to the subset of Anthropic params supported
            ...variant,
            id: modelId,
            description: `${variant.description}${modelMeta.isProfile ? ' (Bedrock Inference Profile)' : ' (Bedrock Foundation Model)'}`,
            label: `${modelMeta.isLegacy ? '🕰️ ' : '' /*🅰️*/}${!modelMeta.isProfile ? variant.label : _labelFromProfile(variant.label, modelId)}`,
            ...(variant.chatPrice && { chatPrice: _priceForId(variant.chatPrice, modelId) }),
            parameterSpecs: [...(variant.parameterSpecs || []), bedrockAPIAnthropic], // NOTE: FILTER MUST ALLOW THIS PARAM TOO!
          }));
      }
      // Unknown Anthropic: 0-day model, not in our hardcoded DB
      else {
        descriptions.push({
          id: modelId,
          label: `${modelMeta.isLegacy ? '🕰️ ' : ''}${!modelMeta.isProfile ? modelMeta.label : _labelFromProfile(modelMeta.label, modelId)} [?]`,
          description: `${modelMeta.provider} model ${modelMeta.isProfile ? ' (Bedrock Inference Profile)' : ' (Bedrock Foundation Model)'}`,
          hidden: modelMeta.isLegacy || modelId.includes('.claude-3-'),
          // default assumptions
          contextWindow: 200000,
          maxCompletionTokens: 64000,
          interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_ANT_PromptCaching],
          parameterSpecs: [bedrockAPIAnthropic],
        });
      }

    } else {

      // curated Responses models served by Mantle: described by the Mantle-only pass below (profiles stay here)
      if (!modelMeta.isProfile && modelMeta.hasMantle && _isKnownMantleResponses(modelId)) continue;

      // Non-Anthropic models - may call them via mantle (if hasMantle) or converse (if not legacy)
      const isMantle = modelMeta.hasMantle;
      const isConverseCapable = !modelMeta.isLegacy;
      const knownBase = modelMeta.isProfile ? _findKnownMantleModel(_stripRegionPrefix(modelId)) : undefined; // a profile of a curated id
      const interfaces = [LLM_IF_OAI_Chat];
      if (modelMeta.reasoning || knownBase?.reasoning) interfaces.push(LLM_IF_OAI_Reasoning);
      if (modelMeta.inputImage || knownBase?.vision) interfaces.push(LLM_IF_OAI_Vision);
      if (isMantle ? !SKIP_MANTLE_TOOLS_IDS.includes(_stripRegionPrefix(modelId)) : isConverseCapable) interfaces.push(LLM_IF_OAI_Fn); // Converse: toolConfig; Mantle: OpenAI tools
      if (modelMeta.outputAudio) interfaces.push(LLM_IF_Outputs_Audio);
      if (modelMeta.outputImage) interfaces.push(LLM_IF_Outputs_Image);
      if (NO_TEMPERATURE_ID_PREFIXES.some(p => _stripRegionPrefix(modelId).startsWith(p))) interfaces.push(LLM_IF_NoTemperature);
      if (SYS0_TO_USR0_IDS.includes(_stripRegionPrefix(modelId))) interfaces.push(LLM_IF_HOTFIX_Sys0ToUsr0);
      const label = modelMeta.isProfile ? _labelFromProfile(knownBase?.label ?? modelMeta.label, modelId) : modelMeta.label; // a curated profile reads as its base: 'GPT-5.4 · Global'
      const labelRepeatsProvider = [modelMeta.provider, _extractProvider(modelId)].some(p => label.toLowerCase().startsWith(p.toLowerCase())); // AWS's spelling or the id's: 'Moonshot AI Kimi K3', 'Mistral Large 3'
      const apiLabel = isMantle ? 'OpenAI-Compatible' : isConverseCapable ? 'Converse' : 'Unsupported';
      // no `pubDate`: AWS only offers host-onboarding dates for these third-party models (see the pubDate note)
      descriptions.push({
        id: modelId,
        label: `${isMantle || isConverseCapable ? symbolMantle : '🚧 '}${labelRepeatsProvider || knownBase ? '' : (modelMeta.provider + ' ')}${label}`,
        description: `${modelMeta.provider} model via ${apiLabel} API${modelMeta.isProfile ? ' (Bedrock Inference Profile)' : ' (Bedrock Foundation Model)'}`,
        // converse.maxTokensMaximum is the output cap on Amazon's own models, the context elsewhere: see the wire type
        ...(knownBase ? { contextWindow: knownBase.ctx, ...(knownBase.out && { maxCompletionTokens: knownBase.out }) }
          : modelMeta.provider === 'Amazon'
            ? { contextWindow: null, ...(modelMeta.converseMaxTokens ? { maxCompletionTokens: modelMeta.converseMaxTokens } : {}) }
            : { contextWindow: modelMeta.converseMaxTokens ?? null }),
        interfaces,
        ..._knownPrice(knownBase, modelId),
        parameterSpecs: [isMantle ? bedrockAPIMantle : bedrockAPIConverse],
        hidden: !(isMantle || isConverseCapable), // show if mantle or converse-capable
      });
      onBedrockSince.set(modelId, modelMeta.onBedrockSince);

    }
  }

  // -> Add remaining Mantle-only models (not matched to any FM/IP)
  for (const mantleId of remainingMantleModelIds) {
    // Anthropic aliases are listed by Mantle but rejected by both OpenAI routes (invoke-only) - and already described above
    if (_seemsAnthropicBedrockModel(mantleId)) continue;
    const known = _findKnownMantleModel(mantleId);
    const isSnapshot = !!known && !(mantleId in KNOWN_MANTLE_ONLY); // dated id of a curated alias
    const isResponsesOnly = known?.api === 'responses';
    const provider = _extractMantleProvider(mantleId);
    const interfaces = [LLM_IF_OAI_Chat];
    if (!SKIP_MANTLE_TOOLS_IDS.includes(_stripRegionPrefix(mantleId))) interfaces.push(LLM_IF_OAI_Fn); // same no-tools rule as the fused loop above
    if (known?.vision) interfaces.push(LLM_IF_OAI_Vision);
    if (known?.reasoning) interfaces.push(LLM_IF_OAI_Reasoning);
    if (SYS0_TO_USR0_IDS.includes(mantleId)) interfaces.push(LLM_IF_HOTFIX_Sys0ToUsr0);
    if (NO_TEMPERATURE_ID_PREFIXES.some(p => mantleId.startsWith(p))) interfaces.push(LLM_IF_NoTemperature);
    descriptions.push({
      id: mantleId,
      label: `${symbolMantle}${known?.label ?? labelForMantle(mantleId, provider)}${!known ? ' [?]' : isSnapshot ? ` (${mantleId.slice(-10)})` : ''}`,
      description: `${provider} model via OpenAI-Compatible ${isResponsesOnly ? 'Responses ' : ''}API on AWS Bedrock Mantle`,
      contextWindow: known?.ctx ?? 131072,
      ...(!known ? { maxCompletionTokens: 16384 } : known.out ? { maxCompletionTokens: known.out } : {}),
      interfaces,
      ..._knownPrice(known, mantleId),
      parameterSpecs: [isResponsesOnly ? bedrockAPIMantleResponses : bedrockAPIMantle],
      hidden: !isResponsesOnly || isSnapshot || !!known?.hidden, // show models with a curated API assignment; hide the rest (listed by Mantle, but unverified: some ids 400 with "isn't supported on this route", others are account-gated) and dated twins of a shown alias
    });
  }

  return descriptions.sort((a, b) => _bedrockModelSort(a, b, onBedrockSince));
}


// --- Helpers ---

/** Find a KNOWN_MANTLE_ONLY entry: exact ID first, then with a trailing '-YYYY-MM-DD' snapshot suffix stripped (e.g. 'openai.gpt-5.4-2026-03-05' -> 'openai.gpt-5.4') */
function _findKnownMantleModel(mantleId: string): typeof KNOWN_MANTLE_ONLY[string] | undefined {
  return KNOWN_MANTLE_ONLY[mantleId] ?? KNOWN_MANTLE_ONLY[mantleId.replace(/-\d{4}-\d{2}-\d{2}$/, '')];
}

function _knownPrice(known: typeof KNOWN_MANTLE_ONLY[string] | undefined, modelId: string): Pick<ModelDescriptionSchema, 'chatPrice'> {
  if (!known?.price || (known.noGlobalPrice && modelId.startsWith('global.'))) return {};
  return { chatPrice: _priceForId(known.price, modelId) };
}

function _isKnownMantleResponses(modelId: string): boolean {
  return _findKnownMantleModel(modelId)?.api === 'responses';
}

// Extract provider name from Mantle model ID (e.g., 'mistral.model-name' -> 'Mistral')
function _extractMantleProvider(modelId: string): string {
  const parts = modelId.split('.');
  return !parts[0] ? 'Unknown' : parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
}

// Build a display label from a Mantle model ID
function labelForMantle(modelId: string, provider: string): string {
  const parts = modelId.split('.');
  const modelPart = parts.slice(1).join('.') || modelId;
  // clean up: remove common suffixes, improve readability
  const cleanLabel = modelPart
    .replace(/-/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
  return `${provider} ${cleanLabel}`;
}

/** Build a profile label: strip redundant region prefix from name, append `· Region` suffix (omit for global) */
function _labelFromProfile(name: string, modelId: string): string {
  const prefix = _extractRegionPrefix(modelId) ?? 'regional';
  // Strip leading "US ", "GLOBAL ", etc. from the AWS-provided name
  const cleanName = name.replace(/^(US|EU|GLOBAL|JP|APAC)\s+/i, '');
  // if (prefix === 'global') return cleanName;
  // Display-friendly casing: US, EU, Global, etc.
  const displayPrefix = prefix === 'global' ? 'Global' : prefix.toUpperCase();
  // return `${cleanName} [${displayPrefix}]`;
  return `${cleanName} · ${displayPrefix}`;
}

/** Extract provider name from inference profile ID */
function _extractProvider(profileId: string): string {
  // Format: region.provider.model-name -> Provider
  const parts = _stripRegionPrefix(profileId).split('.');
  return parts[0] ? parts[0].charAt(0).toUpperCase() + parts[0].slice(1) : 'Unknown';
}

/** Profile region order, shared by every family: global > us > eu > ... > in-region (no prefix) */
function _regionRank(modelId: string): number {
  const prefix = _extractRegionPrefix(modelId);
  return prefix ? ['global', 'us', 'eu', 'jp', 'apac', 'au', 'in', 'ca', 'us-gov'].indexOf(prefix) : 999;
}

/** Sort: Anthropic first, then non-Anthropic by provider > shown > curated order > newest on Bedrock > label */
function _bedrockModelSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema, onBedrockSince: ReadonlyMap<string, string | undefined>): number {
  const aId = _stripRegionPrefix(a.id);
  const bId = _stripRegionPrefix(b.id);
  const aIsAnt = _seemsAnthropicBedrockModel(aId);
  const bIsAnt = _seemsAnthropicBedrockModel(bId);
  if (aIsAnt !== bIsAnt) return aIsAnt ? -1 : 1;

  // --- Non-Anthropic: 🚧-prefixed labels last, then provider, shown before hidden, curated in table order, newest on Bedrock (undated last), then label; a model's profiles together, by region ---
  if (!aIsAnt) {
    const getKnownIdx = (id: string) => {
      const known = _findKnownMantleModel(id);
      return known ? Object.values(KNOWN_MANTLE_ONLY).indexOf(known) : 999;
    };
    const modelLabel = (label: string) => label.replace(/ · [\w-]+$/, ''); // without the region suffix written by _labelFromProfile
    return (a.label.startsWith('🚧') ? 1 : 0) - (b.label.startsWith('🚧') ? 1 : 0)
      || _extractMantleProvider(aId).localeCompare(_extractMantleProvider(bId))
      || (a.hidden ? 1 : 0) - (b.hidden ? 1 : 0)
      || getKnownIdx(aId) - getKnownIdx(bId)
      || (onBedrockSince.get(b.id) ?? '').localeCompare(onBedrockSince.get(a.id) ?? '')
      || modelLabel(a.label).localeCompare(modelLabel(b.label))
      || _regionRank(a.id) - _regionRank(b.id);
  }

  // --- Anthropic: family > class > variant > region ---
  const familyPrecedence: string[][] = [
    ['-fable-5-6', '-mythos-5-6', '-opus-5-6', '-sonnet-5-6', '-haiku-5-6'], // Claude 5.6 gen
    ['-fable-5-5', '-mythos-5-5', '-opus-5-5', '-sonnet-5-5', '-haiku-5-5'], // Claude 5.5 gen
    ['-fable-5-2', '-mythos-5-2', '-opus-5-2', '-sonnet-5-2', '-haiku-5-2'], // Claude 5.2 gen
    ['-fable-5-1', '-mythos-5-1', '-opus-5-1', '-sonnet-5-1', '-haiku-5-1'], // Claude 5.1 gen
    ['-fable-5', '-mythos-5', '-opus-5', '-sonnet-5', '-haiku-5'], // Claude 5 gen
    ['-4-8'], ['-4-7'], ['-4-6'], ['-4-5-'], ['-4-1-'], ['-4-'], ['-3-7-'], ['-3-5-'], ['-3-'],
  ];
  const classPrecedence = ['-fable-', '-mythos-', '-opus-', '-sonnet-', '-haiku-'];

  const getFamilyIdx = (id: string) => familyPrecedence.findIndex(fam => fam.some(f => id.includes(f)));
  const getClassIdx = (id: string) => classPrecedence.findIndex(c => id.includes(c));

  const familyA = getFamilyIdx(aId);
  const familyB = getFamilyIdx(bId);
  if (familyA !== familyB) return (familyA === -1 ? 999 : familyA) - (familyB === -1 ? 999 : familyB);

  const classA = getClassIdx(aId);
  const classB = getClassIdx(bId);
  if (classA !== classB) return (classA === -1 ? 999 : classA) - (classB === -1 ? 999 : classB);

  // Thinking/adaptive variants before plain
  const aIsVariant = !!a.idVariant;
  const bIsVariant = !!b.idVariant;
  if (aIsVariant !== bIsVariant) return aIsVariant ? -1 : 1;

  return _regionRank(a.id) - _regionRank(b.id);
}
