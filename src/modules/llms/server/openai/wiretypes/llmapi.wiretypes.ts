import * as z from 'zod/v4';


// The provider's price of one unit, in dollars per 1K tokens, while the model's own `pricing` is per token
const _wireProviderRatesSchema = z.object({
  prompt: z.string().nullish(),
  completion: z.string().nullish(),
  input_cache_read: z.string().nullish(),
  input_cache_write: z.string().nullish(),
});

// The catalog drifts, and one required field that goes missing fails the whole list: only the fields the mapper cannot
// do without are required, everything else is nullish.
const _wireLlmApiModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  // aliases: z.array(z.string()).optional(),
  created: z.number(),
  description: z.string(),
  // family: z.string().nullish(),    // maker or line ('openai', 'gpt-sol', 'qwen', ...), modality for the rest
  released_at: z.string().nullish(),  // 'YYYY-MM-DD', our pubDate source
  kind: z.string().nullish(),         // 'chat', else what the model is for: 'image', 'video', 'tts', 'stt', 'live', 'embedding', 'rerank', 'decision', 'ocr', ...
  // default_reasoning_level: z.string().nullish(),

  architecture: z.object({
    input_modalities: z.array(z.enum(['text', 'image', 'audio', 'video']).or(z.string())),
    output_modalities: z.array(z.enum(['text', 'image', 'audio', 'video', 'embedding']).or(z.string())),
    // tokenizer: z.string(),
  }),

  // top_provider: z.object({ is_moderated: z.boolean() }),
  providers: z.array(z.object({
    providerId: z.string(),
    // modelName: z.string(),
    pricing: _wireProviderRatesSchema.extend({
      // long-context rates, on the request's input; not always in ascending order
      tiers: z.array(_wireProviderRatesSchema.extend({ up_to_tokens: z.number().nullish() })).nullish(),
      // time-of-day rates: `base` outside the windows
      schedule: z.object({
        base: _wireProviderRatesSchema.nullish(),
        windows: z.array(z.object({ pricing: _wireProviderRatesSchema.nullish() })).nullish(),
      }).nullish(),
    }).nullish(),
    // discount: z.string().nullish(), // '0.3' = 30% off this provider's rates; the prices here are before it, price_summary is after it
    streaming: z.boolean(),
    vision: z.boolean(),
    // cancellation: z.boolean(),
    tools: z.boolean(),
    // parallelToolCalls: z.boolean(),
    reasoning: z.boolean(),
    // reasoningLevels: z.array(z.string()).nullish(), // per-provider copy of the top-level 'reasoning_levels'
    json_output: z.boolean(),
    structured_outputs: z.boolean(),
  })),

  // The first provider's rates, in dollars per token ("0.000003", "3e-7", "0"), at the current hour when they vary by hour
  pricing: _wireProviderRatesSchema.extend({
    // web_search: z.string().nullish(), // per search
  }),

  context_length: z.number().nullish(), // absent on most non-chat models
  max_output_tokens: z.number().nullish(), // 4096 is a placeholder, see the mapper

  supported_parameters: z.array(z.enum([
    'effort',
    'frequency_penalty',
    'max_tokens',
    'presence_penalty',
    'reasoning',
    'reasoning_effort',
    'response_format',
    'temperature',
    'tool_choice',
    'tools',
    'top_p',
  ]).or(z.string())).nullish(), // null on the embedding rows

  // Per-model reasoning ladder, ordered low to high; empty when the model has no effort control.
  // Observed values are all members of the llmVndOaiEffort enum, but stay open: the consumer validates.
  reasoning_levels: z.array(z.enum([
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ]).or(z.string())).nullish(),

  free: z.boolean(),

  // Lifecycle: announced dates, so either can be in the future
  deprecated_at: z.string().nullish(),  // discouraged, still served
  deactivated_at: z.string().nullish(), // not served from then on
});


export type WireLlmApiModel = z.infer<typeof _wireLlmApiModelSchema>;
export const wireLlmApiListOutputSchema = z.object({
  data: z.array(_wireLlmApiModelSchema),
});
