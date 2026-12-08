import * as z from 'zod/v4';


// Shape of https://api.inference.net/v1/models.
// Only `id` is structurally required; optional fields are nullish so catalog drift does not drop the list.
const _wireInferenceNetModelSchema = z.object({
  id: z.string(),
  created: z.number().nullish(),
  name: z.string().nullish(),
  description: z.string().nullish(),
  context_length: z.number().nullish(),
  max_completion_tokens: z.number().nullish(),
  max_output_tokens: z.number().nullish(),
  supports_tools: z.boolean().nullish(),
  reasoning_efforts: z.array(z.string()).nullish(),
  input_modalities: z.array(z.string()).nullish(),
  output_modalities: z.array(z.string()).nullish(),
  supported_endpoints: z.array(z.string()).nullish(),

  pricing: z.object({
    prompt: z.string().nullish(),
    completion: z.string().nullish(),
    input_cache_read: z.string().nullish(),
  }).nullish(),
});


export type WireInferenceNetModel = z.infer<typeof _wireInferenceNetModelSchema>;
export const wireInferenceNetListOutputSchema = z.object({
  data: z.array(_wireInferenceNetModelSchema),
});
