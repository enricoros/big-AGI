import * as z from 'zod/v4';


// [GMI Cloud, 2026-12-14] Shape of https://api.gmi-serving.com/v1/models (72 rows, key required).
// Two row shapes share the array: the standard one (OpenRouter-like `pricing` with per-token USD) and
// `schema_version: '2.4'`, which moves context, caps, pricing and capabilities into per-modality objects.
// Only `id` is structurally required; rows are also parsed one by one (gmiCloudModelsToModelDescriptions),
// so an upstream catalog change drops a row at worst, never the whole service.

const _usd = z.union([z.string(), z.number()]).nullish(); // USD per token, "0.000002000" or 0.000002

const _wireGmiPriceTierSchema = z.object({
  min_prompt_tokens: z.number().nullish(),    // the tier applies above this many prompt tokens
  prompt: _usd,
  completion: _usd,
  input_cache_read: _usd,
  input_cache_write: _usd,
});

const _wireGmiModalityPriceSchema = z.object({
  type: z.string().nullish(),                 // 'prompt' | 'cached_prompt' | 'completion'
  cost_usd: _usd,
  unit: z.string().nullish(),                 // 'token'
});

const _wireGmiInputModalitySchema = z.object({
  type: z.string().nullish(),                 // 'text' | 'image' | ...
  pricing: z.array(_wireGmiModalityPriceSchema).nullish(),
  supported_inputs: z.object({
    max_context_length: z.object({ value: z.number().nullish() }).nullish(),
  }).nullish(),
});

const _wireGmiOutputModalitySchema = z.object({
  type: z.string().nullish(),                 // 'text'
  max_length: z.object({ value: z.number().nullish() }).nullish(),
  streaming: z.boolean().nullish(),
  pricing: z.array(_wireGmiModalityPriceSchema).nullish(),
  supported_parameters: z.record(z.string(), z.unknown()).nullish(), // keys: 'max_tokens' | 'reasoning' | 'tools' | ...
});

export const wireGmiCloudModelSchema = z.object({
  id: z.string().refine(s => s.trim().length > 0), // 'openai/gpt-6.2-astra' - creator/model, the request `model` verbatim
  name: z.string().nullish(),                 // 'gpt-6.2-astra'; on v2.4 rows the upstream repo name
  description: z.string().nullish(),
  created: z.number().nullish(),
  owned_by: z.string().nullish(),             // 'GMI Cloud' on every row
  quantization: z.string().nullish(),         // 'fp8' | 'bf16' | 'fp4' | 'int8' | null
  context_length: z.number().nullish(),
  discount_to_user: z.number().nullish(),     // not mapped: already folded into `pricing`

  // standard shape
  pricing: z.object({
    prompt: _usd,
    completion: _usd,
    input_cache_read: _usd,
    input_cache_write: _usd,
    overrides: z.array(_wireGmiPriceTierSchema).nullish(), // long-context tiers, by min_prompt_tokens
  }).nullish(),

  // schema_version '2.4' shape
  schema_version: z.string().nullish(),
  is_ready: z.boolean().nullish(),
  input_modalities: z.array(z.union([z.string(), _wireGmiInputModalitySchema])).nullish(),
  output_modalities: z.array(z.union([z.string(), _wireGmiOutputModalitySchema])).nullish(),
});

export type WireGmiCloudModel = z.infer<typeof wireGmiCloudModelSchema>;

export const wireGmiCloudListOutputSchema = z.object({
  data: z.array(z.unknown()),
});
