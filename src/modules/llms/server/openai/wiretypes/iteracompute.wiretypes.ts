import * as z from 'zod/v4';


// [IteraCompute, 2026-12-07] Shape of https://api.iteracompute.com/v1/models (70 entries).
// Only `id` is required so upstream catalog additions or optional metadata changes never zero the list.
const _wireIteraComputeModelSchema = z.object({
  id: z.string(),
  created: z.number().nullish(),
  owned_by: z.string().nullish(),
  context_window: z.number().nullish(),
  max_output_tokens: z.number().nullish(),
  is_free: z.boolean().nullish(),
  pricing: z.object({
    input: z.string().nullish(),
    cached_input: z.string().nullish(),
    cache_write: z.string().nullish(),
    output: z.string().nullish(),
  }).nullish(),
  reasoning: z.object({
    supported: z.boolean().nullish(),
    mandatory: z.boolean().nullish(),
    supports_enable_disable: z.boolean().nullish(),
    supported_efforts: z.array(z.string()).nullish(),
    default_effort: z.string().nullish(),
  }).nullish(),
  model_disclosure: z.object({
    vendor: z.string().nullish(),
    request_contract: z.object({
      gateway_endpoints: z.array(z.string()).nullish(),
    }).nullish(),
    model_parameters: z.object({
      limits: z.object({
        context_tokens: z.number().nullish(),
        max_output_tokens: z.number().nullish(),
      }).nullish(),
      features: z.object({
        tools: z.boolean().nullish(),
        reasoning: z.boolean().nullish(),
        vision: z.boolean().nullish(),
        streaming: z.boolean().nullish(),
      }).nullish(),
    }).nullish(),
  }).nullish(),
});


export type WireIteraComputeModel = z.infer<typeof _wireIteraComputeModelSchema>;
export const wireIteraComputeListOutputSchema = z.object({
  data: z.array(_wireIteraComputeModelSchema),
});
