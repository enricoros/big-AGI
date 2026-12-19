import * as z from 'zod/v4';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters'; // imported for making sure we sync
import { LLMS_ALL_INTERFACES } from '~/common/stores/llms/llms.types';


export type RequestAccessValues = { headers: HeadersInit; url: string; };

export type ModelDescriptionSchema = z.infer<typeof ModelDescription_schema>;

// export namespace AixWire_API_ListModels {

/*
 * Note: this needs to be moved to the AixWire_API_ListModels namespace
 * HOWEVER if we did it now there will be some circular dependency issue
 */


/// Benchmark

const BenchmarksScores_schema = z.object({
  cbaElo: z.number().optional(), // Chat Bot Arena ELO score
  // removed others for now to reduce noise - also maybe we shall have a mapping table instead
});


/// Pricing

const PricePerMToken_schema = z.number().or(z.literal('free'));

const PriceUpTo_schema = z.object({
  upTo: z.number().nullable(),
  price: PricePerMToken_schema,
});

const TieredPricing_schema = z.union([
  PricePerMToken_schema,
  z.array(PriceUpTo_schema),
]);

// NOTE: (!) keep this in sync with DPricingChatGenerate (llms.pricing.ts)
const PricingChatGenerate_schema = z.object({
  input: TieredPricing_schema.optional(),
  output: TieredPricing_schema.optional(),
  // Future: Perplexity has a cost per request, consider this for future additions
  // perRequest: z.number().optional(), // New field for fixed per-request pricing
  // prompt cache, one shape for every vendor - see DPricingChatGenerate['cache'] (llms.pricing.ts) for the field semantics
  cache: z.object({
    read: TieredPricing_schema,
    write: TieredPricing_schema.optional(), // absent = writes bill as plain input
    duration: z.number().optional(), // seconds, informational
    // wire compatibility: clients built before 2026-09-03 switch on this tag and throw without it - derived by the server
    // (llmsWireCompatCacheTag), dropped by current clients on ingest (llm.client.ts). TODO: delete after 2026-12-03, all three sites
    cType: z.enum(['ant-bp', 'oai-ac']).optional(),
  }).optional(),
  // per-call server tool fees, $ per 1,000 calls - see DPricingChatGenerate['tools']
  tools: z.object({
    webSearch: z.number().optional(),
  }).optional(),
  // Not for the server-side, computed on the client only
  // _isFree: z.boolean().optional(),
});


/// Model Description (out)
const ModelParameterSpec_schema = z.object({
  /**
   * User-changeable parameters for this LLM.
   *
   * Uncommon idiosyncratic parameters for this model
   * - we have only the 'extra' params here, as `llmRef`, `llmResponseTokens` and `llmTemperature` are common
   * - see `llms.parameters.ts` for the full list
   *
   * NOTE: (!) keep this in sync with `DModelParameterId` (llms.parameters.ts) which is also used in AixAPI_Model when making the request
   */
  paramId: z.enum([
    'llmTopP',
    'llmForceNoStream',
    // Vendor-specific effort params (converge to unified `effort` wire field)
    'llmVndAntEffort',
    'llmVndGemEffort',
    'llmVndOaiEffort',
    'llmVndMiscEffort',
    // Anthropic
    'llmVndAntCodeSandbox',
    'llmVndAntInfSpeed',
    'llmVndAntSkills',
    'llmVndAntThinkingBudget',
    'llmVndAntWebDynamic',
    'llmVndAntWebFetch',
    'llmVndAntWebFetchMaxUses',
    'llmVndAntWebSearch',
    'llmVndAntWebSearchMaxUses',
    // Bedrock
    'llmVndBedrockAPI',
    // DeepSeek
    'llmVndDeepseekReadUrl',
    'llmVndDeepseekWebSearch',
    // Gemini
    'llmVndGeminiAgentViz',
    'llmVndGeminiAspectRatio',
    'llmVndGeminiCodeExecution',
    'llmVndGeminiComputerUse',
    'llmVndGeminiGoogleSearch',
    'llmVndGeminiImageSize',
    'llmVndGeminiMediaResolution',
    'llmVndGeminiThinkingBudget',
    'llmVndGeminiUrlContext',
    // Moonshot
    'llmVndMoonshotWebSearch',
    // OpenAI
    'llmVndOaiPersistent',
    'llmVndOaiReasoningMode',
    'llmVndOaiRestoreMarkdown',
    'llmVndOaiServiceTier',
    'llmVndOaiVerbosity',
    'llmVndOaiWebSearchContext',
    'llmVndOaiWebSearchGeolocation',
    'llmVndOaiImageGeneration',
    'llmVndOaiCodeInterpreter',
    // OpenRouter
    'llmVndOrtWebFetch',
    'llmVndOrtWebSearch',
    'llmVndOrtWebToolsAdvanced',
    // Perplexity
    'llmVndPerplexityDateFilter',
    'llmVndPerplexitySearchMode',
    // xAI
    'llmVndXaiCodeExecution',
    'llmVndXaiSearchInterval',
    'llmVndXaiWebSearch',
    'llmVndXaiXSearch',
    'llmVndXaiXSearchHandles',
  ] satisfies DModelParameterId[]),
  required: z.boolean().optional(),
  hidden: z.boolean().optional(),
  initialValue: z.number().or(z.string()).or(z.boolean()).nullable().optional(),
  // special params
  enumValues: z.array(z.string()).optional(), // restrict enum values for this model
  rangeOverride: z.tuple([z.number(), z.number()]).optional(), // [min, max]
  enumOverlayXPrice: z.record(z.string(), z.number()).optional(), // this model's rates for some enum values, layered over the registry definition's enumXPrice
});

export const ModelDescription_schema = z.object({
  id: z.string(),
  idVariant: z.string().optional(), // only used on the client by '_createDLLMFromModelDescription' to instantiate 'unique' copies of the same model
  label: z.string(),
  created: z.int().optional(),
  updated: z.int().optional(),
  pubDate: z.string().regex(/^\d{8}$/).optional(), // editorial: model's official public release date 'YYYYMMDD'. Required for editorial entries (KnownModelEditorial) and for 0-day-fillable paths (Anthropic placeholder, Gemini unknown-model fallback). Omitted for dynamic-only vendors and unknown variants where we have no reliable signal.
  description: z.string(),
  contextWindow: z.int().nullable(),
  interfaces: z.array(z.enum(LLMS_ALL_INTERFACES).or(z.string())), // backward compatibility: to not Break client-side interface parsing on newer server
  parameterSpecs: z.array(ModelParameterSpec_schema).optional(),
  maxCompletionTokens: z.int().optional(), // the ceiling of the output limit, and where 'llmResponseTokens' starts (up to initialResponseTokensCap)
  initialResponseTokensCap: z.int().optional(), // the most 'llmResponseTokens' starts at, when lower than the default cap (at DLLM creation, on the client); the ceiling is unchanged
  // rateLimits: rateLimitsSchema.optional(),
  benchmark: BenchmarksScores_schema.optional(),
  chatPrice: PricingChatGenerate_schema.optional(),
  hidden: z.boolean().optional(),
});


/// Vendor Lookup for OpenRouter parameter inheritance
// Each vendor's lookup filters to only what works through OpenRouter's OAI-compatible API.
// OpenRouter merges these with its own auto-detected interfaces and params.
export type OrtVendorLookupResult = {
  pubDate?: ModelDescriptionSchema['pubDate'];
  interfaces?: ModelDescriptionSchema['interfaces'];
  parameterSpecs?: ModelDescriptionSchema['parameterSpecs'];
};


/// ListModels Response

/**
 * What the vendor told about the API key and its account while listing. Facts only: the client words them. Every field
 * is optional: vendors tell different things, and most tell nothing.
 */
export type ListModelsAccessStatus = z.infer<typeof ListModelsAccessStatus_schema>;
const ListModelsAccessStatus_schema = z.object({
  freeModelsOnly: z.enum(['free-tier', 'key-limit-zero']).optional(), // the key can call the free models only, and why (a free key, or one limited to $0): the priced ones are listed hidden
  freeRequestsPerDay: z.number().optional(), // what the free models allow this key
  modelsListUnavailable: z.enum(['http-404', 'http-405']).optional(), // the host serves no models list (custom OpenAI-compatible hosts): the listing carries no models, and the client keeps the ones it has
});

export type ListModelsResponse = z.infer<typeof ListModelsResponse_schema>;
export const ListModelsResponse_schema = z.object({
  models: z.array(ModelDescription_schema),
  accessStatus: ListModelsAccessStatus_schema.optional(),
});


/// Upstream resource ids

/**
 * A vendor-issued id (file, container, skill, stored response) that the server places in an upstream URL path,
 * on a request that carries the caller's key or the server's. Plain tokens only: with '/', '.', '?' or '%' an id
 * would address another endpoint of the vendor API.
 */
export const UpstreamResourceId_schema = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/, 'invalid id');


/// File Metadata Response

export const FileMetadataResponse_schema = z.object({
  id: z.string(),
  type: z.literal('file'),
  filename: z.string(),
  mime_type: z.string(),
  size_bytes: z.number(),
  created_at: z.string(),
  downloadable: z.boolean().optional(),
});
