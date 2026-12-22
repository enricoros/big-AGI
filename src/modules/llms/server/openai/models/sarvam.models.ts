import * as z from 'zod/v4';

import type { DModelParameterValue } from '~/common/stores/llms/llms.parameters';
import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';


/* <upkeep>
 * sources    api.sarvam.ai/v2/models, public, describes each model (the base URL ends in /v2: there is no /v2/v1).
 *            docs.sarvam.ai/api/token-factory/models#reasoning for the effort rules, docs.sarvam.ai/api/getting-started/pricing
 * keys       SARVAM_API_KEY
 * list       the same with and without a key, `whitelisted` aside (false: this key gets a 400). `pricing` is in INR, not
 *            mapped: a converted price would drift with the exchange rate. `created` is no pubDate: it is days off the
 *            creator's release on some rows. The older /v1/models lists ids only, which pass with the id as label.
 *            The effort rules agree with the listing and the API, except on two. gemma4: listed as not reasoning, it thinks
 *            when sent any level, all alike, and gets no control. qwen38-27b: lists 'none' only, yet 'low' thinks less
 * probe      unknown request fields 400, and so does an unknown effort. An unlisted effort passes, except on the GLM pair.
 *            sarvam-105b thinks as long at low, medium and high; prompt_tokens tell the Qwen levels apart
 * followers  the listing checker's Sarvam row: sarvam-105b takes 'none'
 * </upkeep> */


export function sarvamHeuristic(hostname: string): boolean {
  return hostname.includes('api.sarvam.ai');
}


// only `id` is required: a field the catalog drops must not empty the service
const _wireSarvamModelSchema = z.object({
  id: z.string(),                             // 'glm5.3-flash' - the request `model`, verbatim
  type: z.string().nullish(),                 // 'chat' | 'decision' (POST /v2/systemone) | 'embedding' (POST /v2/embeddings)
  display_name: z.string().nullish(),         // 'GLM 5.3 Flash'
  owned_by: z.string().nullish(),             // 'sarvam' | 'open-source'
  context_length: z.number().nullish(),
  supports_image_input: z.boolean().nullish(),
  supports_tools: z.boolean().nullish(),      // supports_video_input and supports_audio_input are listed too, not mapped
  description: z.string().nullish(),
  beta: z.boolean().nullish(),
  access: z.string().nullish(),               // 'standard' | 'provisioned'
  reasoning: z.object({                       // null or absent: the model does not reason
    can_disable: z.boolean().nullish(),       // reasoning_effort 'none' turns thinking off
    efforts: z.array(z.string()).nullish(),   // the reasoning_effort levels, 'none' included where can_disable
  }).nullish(),
  default_parameters: z.object({
    temperature: z.number().nullish(),        // not mapped: it is what the API applies when a request names none
    max_tokens: z.number().nullish(),         // the default output budget, reasoning included; absent on qwen38-27b
  }).nullish(),
});

const _wireSarvamListOutputSchema = z.object({
  data: z.array(_wireSarvamModelSchema),
});

type WireSarvamModel = z.infer<typeof _wireSarvamModelSchema>;


// The levels of llmVndOaiEffort a listing can name, in display order.
// Wire-wise the value is sent as `reasoning_effort`, the one field Sarvam reads (the `reasoning` object is a 400).
const _sarvamEffortLevels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly DModelParameterValue<'llmVndOaiEffort'>[];

function _sarvamEffortSpecs(reasoning: WireSarvamModel['reasoning']): ModelDescriptionSchema['parameterSpecs'] {
  // turning thinking off: 'none' among the efforts, or can_disable without it
  const listed = new Set([...(reasoning?.can_disable ? ['none'] : []), ...(reasoning?.efforts ?? [])]);
  const enumValues = _sarvamEffortLevels.filter(level => listed.has(level));
  // a level we cannot name: no control rather than a truncated ladder
  if (enumValues.length !== listed.size)
    return undefined;
  return enumValues.length ? [{ paramId: 'llmVndOaiEffort', enumValues }] : undefined;
}


export function sarvamModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  return _wireSarvamListOutputSchema.parse(wireModels).data

    // chat models only: decision and embedding models have their own endpoints, and 404 on chat completions
    .filter(model => !model.type || model.type === 'chat')

    // listing order kept: serverless models first, then the provisioned ones
    .map((model): ModelDescriptionSchema => {

      // listed for every key, but a 400 without the organisation's access: there to unhide, out of the pickers
      const isProvisioned = model.access === 'provisioned';

      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (model.supports_image_input)
        interfaces.push(LLM_IF_OAI_Vision);
      if (model.supports_tools ?? true) // absent on the ids-only /v1 list: per the docs, every chat model takes tools
        interfaces.push(LLM_IF_OAI_Fn);
      if (model.reasoning)
        interfaces.push(LLM_IF_OAI_Reasoning);

      const parameterSpecs = _sarvamEffortSpecs(model.reasoning);

      const description = [
        model.description || (model.owned_by === 'open-source' ? 'Open-weight model served by Sarvam.' : 'Sarvam AI model.'),
        model.beta ? 'Beta.' : '',
        isProvisioned ? 'Provisioned Throughput: enabled per organisation.' : '',
      ].filter(Boolean).join(' ');

      return {
        id: model.id,
        label: model.display_name || model.id,
        description,
        contextWindow: model.context_length || null,
        interfaces,
        ...(parameterSpecs ? { parameterSpecs } : {}),
        ...(model.default_parameters?.max_tokens ? { maxCompletionTokens: model.default_parameters.max_tokens } : {}),
        ...(isProvisioned ? { hidden: true } : {}),
      };
    });
}
