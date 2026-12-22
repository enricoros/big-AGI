import * as z from 'zod/v4';


// [Novita] Models List API - Response
// Based on https://api.novita.ai/openai/v1/models

// prices in hundredths of a cent per 1M tokens, like the flat *_price_per_m fields. price_per_m is what is charged:
// a discounted row (tencent/hy4, half price) keeps its list price in origin_price_per_m, and the listing gives no end date
const _wireNovitaPriceSchema = z.object({ price_per_m: z.number().optional() }).optional();
const _wireNovitaPricesSchema = z.object({
  prompt: _wireNovitaPriceSchema,
  completion: _wireNovitaPriceSchema,
  input_cache_read: _wireNovitaPriceSchema,
  input_cache_write: _wireNovitaPriceSchema, // on few rows: above the input price on Qwen, equal to it on Kimi K3 and K3.1
});

export const wireNovitaModelSchema = z.object({
  id: z.string(),
  object: z.literal('model'),
  created: z.number(),
  owned_by: z.string().optional(),

  // Novita-specific fields
  display_name: z.string().optional(),
  title: z.string().optional(), // the id again
  description: z.string().optional(),
  context_size: z.number().optional(),
  max_output_tokens: z.number().optional(),
  input_token_price_per_m: z.number().optional(),
  output_token_price_per_m: z.number().optional(),
  pricing: _wireNovitaPricesSchema.optional(),
  is_tiered_billing: z.boolean().optional(),
  tiered_billing_configs: z.array(z.object({ // input-length tiers; the flat fields hold the first
    max_tokens: z.number().optional(),
    pricing: _wireNovitaPricesSchema.optional(),
  })).optional(),
  model_type: z.string().optional(), // "chat"
  status: z.number().optional(),

  // Capabilities
  features: z.array(z.string()).optional(), // ["serverless", "function-calling", "reasoning", "structured-outputs"]
  endpoints: z.array(z.string()).optional(), // ["chat/completions", "completions", "anthropic", "responses"], absent on image models
  input_modalities: z.array(z.string()).optional(), // ["text", "image", "video", "audio"]
  output_modalities: z.array(z.string()).optional(), // ["text", "audio"]

  // Optional fields from standard OpenAI-compatible response
  root: z.string().optional(),
  parent: z.string().optional(),
  permission: z.any().optional(),
  tags: z.array(z.string()).optional(),
});

export const wireNovitaListOutputSchema = z.object({
  data: z.array(wireNovitaModelSchema),
});

export type WireNovitaModel = z.infer<typeof wireNovitaModelSchema>;
