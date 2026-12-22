import * as z from 'zod/v4';

import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';


/* <upkeep>
 * sources    api.arcee.ai/openapi.json for the list schema (APIModelResponse) and the request allowlist
 *            (ChatCompletionRequest); docs.arcee.ai/get-started/pricing.md for the served ids and their prices. The docs'
 *            api-reference/models.md still shows the schema before this one
 * keys       ARCEEAI_API_KEY
 * list       GET /api/v1/models, key required: OpenRouter's schema, and OpenRouter's `created` on every row. Third-party
 *            open models only: Arcee's own Trinity is 'Not Hosted' (docs), and off OpenRouter's list too. Prices match
 *            the docs
 * alive      1 token. 404 model.not_accessible is the one answer for a retired id, an unknown id and an id outside the
 *            key's access profile
 * probe      a top-level field off the allowlist 400s 'Extra inputs are not permitted': thinking, enable_thinking,
 *            verbosity, service_tier, and include_reasoning, which supported_parameters lists. A bad effort or temperature
 *            400s as a bare provider.bad_request, naming no valid value. Measure effort by completion_tokens and
 *            reasoning_content length: reasoning_tokens is an estimate from the text length, half the real count on a
 *            digit-heavy trace
 * traps      a body over ~4 MB (3.9 passes, 4.4 does not) 400s provider.context_window_exceeded at any token count
 * followers  no vendor of its own: an OpenAI service on api.arcee.ai, matched by arceeAIHeuristic, and the _openaiCompat
 *            bucket of llms.defs.manifest.ts
 * </upkeep> */


// --- Arcee AI Model ID inference (auto-derived from _arceeKnownModels) ---
export type LlmsArceeAIModelId = typeof _arceeKnownModels[number]['idPrefix'];


export function arceeAIHeuristic(hostname: string) {
  return hostname.includes('arcee.ai');
}


// GET /v1/models: a subset of APIModelResponse (see <upkeep>). Prices are dollars per token, as strings
const _wireArceeAIModelSchema = z.object({
  id: z.string(),
  hugging_face_id: z.string().nullish(),
  name: z.string().nullish(),
  created: z.number().nullish(),
  description: z.string().nullish(),
  context_length: z.number().nullish(),
  architecture: z.object({
    input_modalities: z.array(z.string()).nullish(),
    output_modalities: z.array(z.string()).nullish(),
  }).nullish(),
  supported_parameters: z.array(z.string()).nullish(),
  reasoning: z.object({
    default_enabled: z.boolean().nullish(),
    supported_efforts: z.array(z.string()).nullish(),
    default_effort: z.string().nullish(),
  }).nullish(),
  pricing: z.object({
    prompt: z.string().nullish(),
    completion: z.string().nullish(),
    image: z.string().nullish(),
    request: z.string().nullish(),
    input_cache_read: z.string().nullish(),
  }).nullish(),
});

const _wireArceeAIListOutputSchema = z.object({
  data: z.array(_wireArceeAIModelSchema),
});

type WireArceeAIModel = z.infer<typeof _wireArceeAIModelSchema>;


// no curated rows: the list describes each model
const _arceeKnownModels = llmsDefineManualMappings([]);


// The effort levels we take from a model's `reasoning.supported_efforts`, in display order (the list's own order varies).
// A model that lists none of them gets no control
const _arceeEffortValues = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;


function _prettyModelName(model: WireArceeAIModel): string {
  if (model.name)
    return model.name;
  // fallback: capitalize the id
  return model.id
    .replaceAll(/[-_]/g, ' ')
    .split(' ')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}


function _arceePerTokenToPerMToken(perToken: string | undefined): number | undefined {
  if (!perToken) return undefined;
  const val = parseFloat(perToken);
  if (!val || !isFinite(val)) return undefined;
  return Math.round(val * 1_000_000 * 1000) / 1000; // round to 3 decimals
}


export function arceeAIModelsToModelDescriptions(wireModelsResponse: unknown): ModelDescriptionSchema[] {
  return _wireArceeAIListOutputSchema.parse(wireModelsResponse).data

    .map((model): ModelDescriptionSchema => {

      const dateSuffix = model.created ? ` (${new Date(model.created * 1000).toISOString().slice(0, 10)})` : '';
      const label = _prettyModelName(model) + dateSuffix;
      const descParts = [(model.description || 'Arcee AI model').replace(/^"+|"+$/g, '')]; // some descriptions arrive quote-wrapped
      if (model.hugging_face_id)
        descParts.push(`- ${model.hugging_face_id}`);
      const description = descParts.join(' ') + '.';
      const contextWindow = model.context_length || null;
      // no output cap is listed

      // interfaces from supported_parameters and architecture
      const params = new Set(model.supported_parameters || []);
      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (params.has('tools'))
        interfaces.push(LLM_IF_OAI_Fn);
      if (model.architecture?.input_modalities?.includes('image'))
        interfaces.push(LLM_IF_OAI_Vision);
      if (params.has('response_format') || params.has('structured_outputs'))
        interfaces.push(LLM_IF_OAI_Json);
      if (params.has('reasoning'))
        interfaces.push(LLM_IF_OAI_Reasoning);

      const efforts = _arceeEffortValues.filter(e => model.reasoning?.supported_efforts?.includes(e));

      const inputPrice = _arceePerTokenToPerMToken(model.pricing?.prompt ?? undefined);
      const outputPrice = _arceePerTokenToPerMToken(model.pricing?.completion ?? undefined);
      const cacheReadPrice = _arceePerTokenToPerMToken(model.pricing?.input_cache_read ?? undefined);
      const chatPrice = (inputPrice !== undefined || outputPrice !== undefined) ? {
        input: inputPrice,
        output: outputPrice,
        ...(cacheReadPrice ? { cache: { read: cacheReadPrice } } : {}),
      } : undefined;

      return fromManualMapping(_arceeKnownModels, model.id, model.created ?? undefined, undefined, {
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        interfaces,
        ...(efforts.length ? { parameterSpecs: [{ paramId: 'llmVndOaiEffort' as const, enumValues: efforts }] } : {}),
        chatPrice,
        hidden: false,
      });
    })

    .sort((a: ModelDescriptionSchema, b: ModelDescriptionSchema): number => {
      if (a.created !== b.created)
        return (b.created || 0) - (a.created || 0);
      return a.id.localeCompare(b.id);
    });
}
