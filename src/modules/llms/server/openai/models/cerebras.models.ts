import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import { createDebugWireLogger } from '~/server/wire';
import { fetchJsonOrTRPCThrow } from '~/server/trpc/trpc.router.fetchers';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { formatPubDate, fromManualMapping, type KnownLink, type KnownModel, llmDevCheckModels_DEV, llmsDefineModels } from '../../models.mappings';
import { openAIAccess, type OpenAIAccessSchema } from '../openai.access';
import { wireCerebrasListOutputSchema, type WireCerebrasModel } from '../wiretypes/cerebras.wiretypes';


/* <lineup>
 * GPT OSS      Llama 3.1 8B and 3.3 70B, Llama 4, Qwen 3 32B, Qwen 3 235B -> GPT OSS 120B
 * Vision       Gemma 4 31B -> Qwen 3.8 27B
 * Evaluation   Inkling 2 Small (preview), until 2027-01-13
 * Gone         GLM 4.7, with no successor. Gemma 4 and the GLM, Kimi and MiniMax families are on Dedicated Inference only,
 *              under an endpoint id of the customer's, never on the public catalog
 *
 * GPT OSS      thinks always
 * Inkling 2    the only one that reads images in tool results, and with levels above 'high'
 * </lineup> */

/* <upkeep>
 * sources    inference-docs.cerebras.ai: llms.txt is the index, and any page + '.md' is raw. models/<page>.md: price, window
 *            and output cap by plan; capabilities/reasoning.md: effort values per model; support/change-log.md and
 *            support/deprecation.md. cerebras.ai/pricing has the end dates of evaluation models, which the docs lack
 * keys       CEREBRAS_API_KEY, on Pay as You Go: 150K uncached tokens a minute per model (500K on GPT OSS), which reserves
 *            max_completion_tokens up front. Cap the output, and run few at a time
 * list       /public/v1/models: price, caps and limits. /v1/models has the ids only, and ?format=openrouter adds nothing true
 *            (its input_cache_read is 0, and cached input bills in full). The limits can be the Free Trial's: a row has
 *            those of Pay as You Go
 * alive      404 model_archived: retired from Shared Inference
 * probe      unknown fields 400, so acceptance counts, but max_completion_tokens is not checked against the cap. A nonsense
 *            reasoning_effort prints the API's enum, not the model's
 * cache      automatic, in blocks of 128 tokens, with no discount: cache.read repeats the input price, or cached tokens
 *            would cost 0
 * followers  TogetherAI cites the GPT OSS date (`= cerebras.models.ts`)
 * </upkeep> */


// --- Cerebras Model ID inference (auto-derived from _knownCerebrasModels) ---
export type LlmsCerebrasModelId = (typeof _knownCerebrasModels)[number]['idPrefix'];


// Rich public catalog endpoint - far more metadata than the authenticated /v1/models (id/created/owned_by only).
// Unauthenticated, OpenAI-shaped envelope. See cerebras.wiretypes.ts.
const CEREBRAS_PUBLIC_MODELS_PATH = '/public/v1/models';

// dev options
const DEV_DEBUG_CEREBRAS_MODELS = Release.IsNodeDevBuild; // not in staging to reduce noise

// shared interface bundles
const IF_CHAT_FN = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn];


/**
 * The rows win over the public catalog, whose metadata lags for new models; the catalog fills in the models without a row.
 */
type _CerebrasModelDef = (KnownModel & { pubDate?: string }) | KnownLink;

const _knownCerebrasModels = llmsDefineModels<_CerebrasModelDef>()([
  {
    idPrefix: 'gpt-oss-120b',
    label: 'GPT OSS 120B',
    pubDate: '20250805',
    description: 'OpenAI flagship open-weight MoE (120B total, 5.1B active) on Cerebras (~3,000 tok/s). Reasoning (default medium effort) and function calling. 131K context, 40K max output.',
    contextWindow: 131072,
    maxCompletionTokens: 40960,
    interfaces: [...IF_CHAT_FN, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    parameterSpecs: [
      // 'none' passes schema validation but 400s in the chat template ("Supported values are 'low', 'medium', and 'high'")
      { paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] },
    ],
    chatPrice: { input: 0.35, output: 0.75, cache: { read: 0.35 } },
    benchmark: { cbaElo: 1352 }, // lmarena: gpt-oss-120b
  },

  {
    idPrefix: 'qwen-3.8-27b',
    label: 'Qwen 3.8 27B',
    pubDate: '20260814', // = alibaba.models.ts 'qwen3.8-27b'
    description: 'Alibaba Qwen 3.8 27B dense vision-language model on Cerebras (~1,850 tok/s). Vision (base64 PNG/JPEG, max 10 images), function calling, reasoning (on by default at high, off via effort). 131K context (65K free tier), 40K max output.',
    contextWindow: 131072, // Pay as You Go; the catalog has the Free Trial's 65,536
    maxCompletionTokens: 40960,
    interfaces: [...IF_CHAT_FN, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    parameterSpecs: [
      // full ladder, all four distinct (hidden-preamble prompt-token fingerprint: none 13 / medium 11 / low 41 / high 53 = unset default)
      { paramId: 'llmVndOaiEffort', enumValues: ['none', 'low', 'medium', 'high'] },
    ],
    chatPrice: { input: 0.99, output: 1.49, cache: { read: 0.99 } },
    benchmark: { cbaElo: 1436 }, // lmarena: qwen3.8-27b
  },

  // 2027-01-13: end of the evaluation (cerebras.ai/pricing). Remove the row if the catalog drops the id
  {
    isPreview: true,
    idPrefix: 'inkling-2-small',
    label: 'Inkling 2 Small (Preview)',
    pubDate: '20261109', // = together.models.ts 'thinkingmachines/Inkling-2-Small'
    description: 'Thinking Machines Lab open-weights multimodal MoE (594B total, 17B active) on Cerebras (~1,500 tok/s), for coding and tool use. Vision (base64 PNG/JPEG, max 10 images), function calling, reasoning (high by default). 262K context (64K free tier), 40K max output.',
    contextWindow: 262144,
    maxCompletionTokens: 40960,
    interfaces: [...IF_CHAT_FN, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_OAI_PromptCaching],
    parameterSpecs: [
      // no 'none': with a system prompt it moves the trace into the content. 'xhigh' is 'max', per the docs
      { paramId: 'llmVndOaiEffort', enumValues: ['minimal', 'low', 'medium', 'high', 'max'] },
    ],
    chatPrice: { input: 0.19, output: 1.50, cache: { read: 0.19 } },
    benchmark: { cbaElo: 1412 }, // lmarena: inkling-2-small
  },
]);


/**
 * Builds a tolerant fallback definition from the rich public-catalog entry, so UNKNOWN/new models
 * surface with their real capabilities/limits/pricing instead of a generic hidden placeholder.
 * (Used only when a model isn't in the editorial table above.)
 */
function _cerebrasApiModelToFallback(model: WireCerebrasModel): KnownModel {
  const caps = model.capabilities ?? {};
  const limits = model.limits ?? {};

  // interfaces: chat is implied; add the rest from advertised capabilities (relaxed - missing => off)
  const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
  if (caps.vision || /image|vision/.test(model.architecture?.modality ?? '')) interfaces.push(LLM_IF_OAI_Vision); // catalog uses e.g. 'text+vision'
  if (caps.function_calling || caps.tools) interfaces.push(LLM_IF_OAI_Fn);
  if (caps.reasoning) interfaces.push(LLM_IF_OAI_Reasoning);
  // NOTE: structured_outputs/json_mode -> LLM_IF_OAI_Json is intentionally omitted (that interface is currently suspended)

  // reasoning effort param (OpenAI-style reasoning_effort) when reasoning is advertised; no enumValues
  // => the full registry range applies (vendor default), since we can't know the model's exact set
  const parameterSpecs: ModelDescriptionSchema['parameterSpecs'] = [];
  if (caps.reasoning) parameterSpecs.push({ paramId: 'llmVndOaiEffort' });

  // pricing: dollar-per-token strings -> $/M tokens; both 0 (or absent/non-numeric) => free
  const inputPerM = parseFloat(model.pricing?.prompt ?? '') * 1_000_000;
  const outputPerM = parseFloat(model.pricing?.completion ?? '') * 1_000_000;
  const isFree = !Number.isFinite(inputPerM) || !Number.isFinite(outputPerM) || (inputPerM === 0 && outputPerM === 0);
  const chatPrice = isFree ? { input: 'free' as const, output: 'free' as const } : { input: inputPerM, output: outputPerM };

  const isPreview = !!model.preview;
  // catalog context or null, never a guess
  // no '[?]' marker (evaluated 2026-08-14): API-characterized (modality filter + catalog capabilities) - see llmsLabelUncurated
  const contextWindow = limits.max_context_length || null;
  const label = (model.name || model.id.replaceAll(/[_-]/g, ' ')) + (isPreview ? ' (Preview)' : '');

  return {
    idPrefix: model.id,
    isPreview,
    label,
    description: model.description || 'New Cerebras model.',
    contextWindow,
    ...(limits.max_completion_tokens ? { maxCompletionTokens: limits.max_completion_tokens } : {}),
    interfaces,
    ...(parameterSpecs.length ? { parameterSpecs } : {}),
    chatPrice,
    // visible by default (forward-compat): surface new models with their real catalog metadata
  };
}

function _cerebrasModelFilter(model: WireCerebrasModel): boolean {
  // drop deprecated models
  if (model.deprecated) return false;
  // drop clearly non-text models (pure image/embedding); keep when modality is unknown (forward-compat)
  const modality = model.architecture?.modality;
  if (modality && !modality.includes('text')) return false;
  return !!model.id;
}

function _cerebrasModelSortFn(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  // sort hidden at the end
  if (a.hidden && !b.hidden) return 1;
  if (!a.hidden && b.hidden) return -1;

  // sort as per their order in the known models
  const aIndex = _knownCerebrasModels.findIndex((base) => a.id.startsWith(base.idPrefix));
  const bIndex = _knownCerebrasModels.findIndex((base) => b.id.startsWith(base.idPrefix));
  if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex;
  if (aIndex !== -1) return -1; // known before unknown
  if (bIndex !== -1) return 1;

  return a.id.localeCompare(b.id);
}


// Next.js Edge Runtime detection (Vercel sets this global to a string in the edge runtime; undefined
// in Node and the browser). Ambient `typeof` is safe even when the global doesn't exist at runtime.
declare global {
  // noinspection ES6ConvertVarToLetConst
  var EdgeRuntime: string | undefined;
}

/**
 * Explicit gate for the live catalog fetch - per-runtime status of Cerebras' Cloudflare bot-management:
 * - Vercel Edge runtime: always 403'd (verified) - detected via the EdgeRuntime global, skip the doomed call.
 * - Node (incl. a VPS/origin deployment) and browsers: clear Cloudflare fine (verified) - live fetch allowed.
 * - other/future runtimes (e.g. workerd): unverified - live fetch attempted, editorial DB on failure; set
 *   LLMS_CEREBRAS_SKIP_LIVE=1 in the server env to force the editorial DB without attempting.
 * NOTE: raw process.env read (not env.server) because this file is also bundled client-side (CSF).
 */
function _cerebrasSkipLiveCatalog(): boolean {
  if (typeof EdgeRuntime === 'string') return true;
  return typeof process !== 'undefined' && process.env?.LLMS_CEREBRAS_SKIP_LIVE === '1';
}

/**
 * Lists Cerebras models. The split is by RUNTIME, not by CSF:
 * api.cerebras.ai is behind Cloudflare bot-management that 403s the EDGE-runtime fetch (a challenge
 * HTML page) while allowing Node and browsers (verified: same code, plain-Node fetch -> 200, edge -> 403).
 * - blocked/disabled runtimes (see _cerebrasSkipLiveCatalog): skip the doomed call, serve the editorial DB.
 * - everywhere else - Node tools (e.g. llm-registry-sync), and the browser under CSF / Direct Connection:
 *   fetch the rich live /public/v1/models catalog (full metadata + forward-compatible discovery), with a
 *   DB fallback if the network hiccups.
 * Kept here (not in the shared dispatch) because the endpoint, wire schema, runtime branching, and
 * editorial overrides are all Cerebras-specific.
 */
export async function cerebrasFetchModelDescriptions(access: OpenAIAccessSchema, signal?: AbortSignal): Promise<ModelDescriptionSchema[]> {

  // [blocked/disabled runtime] don't even attempt the fetch - use the hardcoded DB
  if (_cerebrasSkipLiveCatalog())
    return _cerebrasEditorialModelDescriptions();

  // [Node / browser] fetch the rich public catalog (unauthenticated, but routed through openAIAccess to
  // keep the "missing key" UX consistent). No User-Agent needed: Node/browsers already clear Cloudflare.
  try {
    const _wire = createDebugWireLogger('LLMs/Cerebras');
    const { headers, url } = openAIAccess(access, null, CEREBRAS_PUBLIC_MODELS_PATH);
    _wire?.logRequest('GET', url, headers);
    const wireModels = await fetchJsonOrTRPCThrow({ url, headers, name: 'Cerebras', signal });
    _wire?.logResponse(wireModels);
    return _cerebrasModelsToModelDescriptions(wireModels);
  } catch (error) {
    if (signal?.aborted) throw error; // never mask a user cancellation
    // network/Cloudflare hiccup outside the edge runtime: degrade to the editorial DB rather than failing
    console.warn('[Cerebras] live catalog fetch failed, using editorial models:', (error as Error)?.message || error);
    return _cerebrasEditorialModelDescriptions();
  }
}


/** Converts the editorial _knownCerebrasModels table directly to descriptions (no API). */
function _cerebrasEditorialModelDescriptions(): ModelDescriptionSchema[] {
  return _knownCerebrasModels
    // each entry matches itself exactly in fromManualMapping, so the editorial def wins; the fallback is never used
    .map((known) => fromManualMapping(_knownCerebrasModels, known.idPrefix, undefined, undefined, _CEREBRAS_EDITORIAL_DUMMY_FALLBACK))
    .sort(_cerebrasModelSortFn);
}

const _CEREBRAS_EDITORIAL_DUMMY_FALLBACK: KnownModel = { idPrefix: '', label: '', description: '', contextWindow: null, interfaces: [LLM_IF_OAI_Chat] };

/**
 * Parses the rich /public/v1/models catalog into model descriptions.
 * Editorial table wins for known models; tolerant API-derived fallback for unknown/new models.
 */
function _cerebrasModelsToModelDescriptions(wireResponse: unknown): ModelDescriptionSchema[] {
  const models = wireCerebrasListOutputSchema.parse(wireResponse).data ?? [];

  // [DEV] check for stale editorial definitions (unknowns are expected - they flow through the fallback)
  _cerebrasValidateModelDefs_DEV(models.map((m) => m.id));

  return models
    .filter(_cerebrasModelFilter)
    .map((model): ModelDescriptionSchema => {
      // editorial (known) wins; rich fallback fills unknown/new models
      const description = fromManualMapping(_knownCerebrasModels, model.id, model.created || undefined, undefined, _cerebrasApiModelToFallback(model));

      // pubDate fallback: derive a day-precision pubDate from the API 'created' to drive the "new" badge.
      // An editorial pubDate (from _knownCerebrasModels) always wins.
      if (description.pubDate === undefined && description.created) description.pubDate = formatPubDate(description.created);

      return description;
    })
    .sort(_cerebrasModelSortFn);
}

function _cerebrasValidateModelDefs_DEV(apiModelIds: string[]): void {
  if (DEV_DEBUG_CEREBRAS_MODELS)
    llmDevCheckModels_DEV(
      'Cerebras',
      apiModelIds,
      _knownCerebrasModels.map((m) => m.idPrefix),
      { checkUnknown: false },
    );
}
