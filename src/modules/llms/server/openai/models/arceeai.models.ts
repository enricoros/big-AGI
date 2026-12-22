import * as z from 'zod/v4';

import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { formatPubDate, fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';


/* <upkeep>
 * sources    api.arcee.ai/openapi.json for the list schema (APIModelResponse) and the request allowlist
 *            (ChatCompletionRequest); docs.arcee.ai/get-started/pricing.md for the served ids and their prices. The docs'
 *            api-reference/models.md still shows the schema before this one
 * keys       ARCEEAI_API_KEY
 * list       GET /api/v1/models, key required: OpenRouter's schema, and OpenRouter's `created` on every row. Third-party
 *            open models only: Arcee's own Trinity is 'Not Hosted' (docs), and off OpenRouter's list too. Prices match
 *            the docs, and tools, image input, JSON output and cache reads answer as listed. Where it is wrong, the parser
 *            says so: a context_length, a missing 'none'
 * alive      1 token. 404 model.not_accessible is the one answer for a retired id, an unknown id and an id outside the
 *            key's access profile
 * probe      a top-level field off the allowlist 400s 'Extra inputs are not permitted': thinking, enable_thinking,
 *            verbosity, service_tier, and include_reasoning, which supported_parameters lists. A bad effort or temperature
 *            400s as a bare provider.bad_request, naming no valid value. Measure effort by completion_tokens and
 *            reasoning_content length: reasoning_tokens is an estimate from the text length, half the real count on a
 *            digit-heavy trace. An unlisted level is accepted and runs as a listed one: minimal as low, medium as high,
 *            xhigh as max (GLM 5.3, Kimi K3.1 Pro)
 * traps      a body over ~4 MB (3.9 passes, 4.4 does not) 400s provider.context_window_exceeded at any token count
 * followers  no vendor of its own: an OpenAI service on api.arcee.ai, matched by arceeAIHeuristic, and the _openaiCompat
 *            bucket of llms.defs.manifest.ts
 * </upkeep> */


// --- Arcee AI Model ID inference (auto-derived from _arceeKnownModels) ---
export type LlmsArceeAIModelId = typeof _arceeKnownModels[number]['idPrefix'];


export function arceeAIHeuristic(hostname: string) {
  return hostname.includes('arcee.ai');
}


// GET /v1/models: of APIModelResponse (see <upkeep>), only the fields we read, so that a change in another cannot fail the
// parse. Prices are dollars per token, as strings
const _wireArceeAIModelSchema = z.object({
  id: z.string(),
  hugging_face_id: z.string().nullish(),
  name: z.string().nullish(),
  created: z.number().nullish(),
  description: z.string().nullish(),
  context_length: z.number().nullish(),
  architecture: z.object({
    input_modalities: z.array(z.string()).nullish(),
  }).nullish(),
  supported_parameters: z.array(z.string()).nullish(),
  reasoning: z.object({
    supported_efforts: z.array(z.string()).nullish(),
    mandatory: z.boolean().nullish(),
  }).nullish(),
  pricing: z.object({
    prompt: z.string().nullish(),
    completion: z.string().nullish(),
    input_cache_read: z.string().nullish(),
  }).nullish(),
});

const _wireArceeAIListOutputSchema = z.object({
  data: z.array(_wireArceeAIModelSchema),
});


// no curated rows: the list describes each model
const _arceeKnownModels = llmsDefineManualMappings([]);


// The effort levels we take from a model's `reasoning.supported_efforts`, in display order (the list's own order varies).
// A model that lists none of them gets no control
const _arceeEffortValues = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

// A context window smaller than the listed one, by id
const _arceeContextCaps: Record<string, number> = {
  // listed 1,310,720. Flash takes a 1.04M-token prompt and 400s on 1.06M; 5.3 400s on 1.06M, and its 1.04M was not run
  'zai-org/glm-5.3': 1_048_576,
  'zai-org/glm-5.3-flash': 1_048_576,
};


function _arceePerTokenToPerMToken(perToken: string | undefined): number | undefined {
  if (!perToken) return undefined;
  const val = parseFloat(perToken);
  if (!val || !isFinite(val)) return undefined;
  return Math.round(val * 1_000_000 * 1e6) / 1e6; // off the float noise of the product
}


export function arceeAIModelsToModelDescriptions(wireModelsResponse: unknown): ModelDescriptionSchema[] {
  return _wireArceeAIListOutputSchema.parse(wireModelsResponse).data

    .map((model): ModelDescriptionSchema => {

      // 'DeepSeek: DeepSeek V4.1 Flash' -> 'DeepSeek V4.1 Flash': the creator prefix goes where the name repeats it
      const label = (model.name || model.id).replace(/^([^:]+): (?=\1)/, '');
      const descParts = [(model.description || 'Model hosted by Arcee AI').replace(/^"+|"+$/g, '')]; // some descriptions arrive quote-wrapped
      if (model.hugging_face_id)
        descParts.push(`- ${model.hugging_face_id}`);
      const description = descParts.join(' ') + '.';
      const contextCap = _arceeContextCaps[model.id];
      const contextWindow = (contextCap && model.context_length ? Math.min(model.context_length, contextCap) : model.context_length) || null;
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

      // 'none' also where a model with levels is not `mandatory`: the Kimi pair does not list it, and it turns their thinking
      // off (no reasoning_content, 67 fewer prompt tokens), as it does on the DeepSeek pair, which lists it. Where reasoning
      // is mandatory, the GLM pair, it 400s
      const { supported_efforts: listedEfforts, mandatory } = model.reasoning ?? {};
      const efforts = !listedEfforts?.length ? []
        : _arceeEffortValues.filter(e => listedEfforts.includes(e) || (e === 'none' && mandatory === false));

      const inputPrice = _arceePerTokenToPerMToken(model.pricing?.prompt ?? undefined);
      const outputPrice = _arceePerTokenToPerMToken(model.pricing?.completion ?? undefined);
      const cacheReadPrice = _arceePerTokenToPerMToken(model.pricing?.input_cache_read ?? undefined);
      const chatPrice = (inputPrice !== undefined || outputPrice !== undefined) ? {
        input: inputPrice,
        output: outputPrice,
        ...(cacheReadPrice ? { cache: { read: cacheReadPrice } } : {}),
      } : undefined;
      // caching is automatic (a repeated prompt reads from it on all six): a cache read price gets the informational tag
      if (cacheReadPrice)
        interfaces.push(LLM_IF_OAI_PromptCaching);

      return fromManualMapping(_arceeKnownModels, model.id, model.created ?? undefined, undefined, {
        idPrefix: model.id,
        label,
        // `created` is OpenRouter's index date (see <upkeep>): the creator's release day, or a few days after it
        ...(model.created ? { pubDate: formatPubDate(model.created) } : {}),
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
