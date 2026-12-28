import * as z from 'zod/v4';


// GET nexroute.run/v1/models, public, in the OpenAI 'list' envelope. Every model carries its type, task,
// description and price; the price unit differs by kind (tokens, images, minutes, characters)
const _wireNexRouteModelSchema = z.object({
  id: z.string(),
  object: z.string(),
  created: z.number(),
  owned_by: z.string(),
  type: z.string(),          // 'chat', 'embedding', 'image', 'audio'
  category: z.string(),      // a finer group inside the type ('reasoning_code', 'chat_fast', ...)
  task: z.string(),          // what the model is for ('Text Generation', 'Text-to-Image', ...)
  description: z.string(),
  is_new: z.boolean(),
  pricing: z.object({
    currency: z.string(),
    unit: z.string(),        // 'per_1m_tokens', 'per_image', 'per_minute', 'per_1k_chars'
    input_per_1m_usd: z.number().optional(),
    output_per_1m_usd: z.number().optional(),
  }),
});


export type WireNexRouteModel = z.infer<typeof _wireNexRouteModelSchema>;
export const wireNexRouteListOutputSchema = z.object({
  data: z.array(_wireNexRouteModelSchema),
});
