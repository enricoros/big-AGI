import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_Outputs_Audio, LLM_IF_Outputs_Image } from '~/common/stores/llms/llms.types';
import type { DModelParameterValue } from '~/common/stores/llms/llms.parameters';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';

import { wireLlmApiListOutputSchema, type WireLlmApiModel } from '../wiretypes/llmapi.wiretypes';


/* <upkeep>
 * sources    api.llmapi.ai/v1/models describes each model, prices included. docs.llmapi.ai/llms.txt indexes the docs; add .md
 *            to a page for its text. No OpenAPI file, no changelog
 * keys       none on file, so nothing about the requests is measured. The listing is public
 * list       the whole catalog, every kind. ?include_deactivated=true adds what was retired, and when
 * dates      released_at can be a placeholder, or the date of an earlier model of the family
 * price      `pricing` is the first provider's, before its discount, and routing can pick another. On grok-4.7 it is the
 *            long-context rate, and price_summary agrees with the tiers: the mapper prefers the tiers. price_summary is
 *            the cheapest provider's, after its discount
 * effort     reasoning_levels is the gateway's, and its providers can list others
 * </upkeep> */


// --- LLMAPI Model ID inference (auto-derived from _llmapiKnownModels) ---
export type LlmsLlmApiModelId = typeof _llmapiKnownModels[number]['idPrefix'];


export function llmapiHeuristic(hostname: string): boolean {
  return hostname.includes('.llmapi.ai');
}


const _llmapiKnownModels = llmsDefineManualMappings([
  // NOTE: dynamic-only for now, no manual patching needed
]);

// the gateway's own routers: no model, no price
const _llmapiDenyIds: string[] = ['custom', 'auto'] as const;

// what the catalog says when it does not know the output limit: GPT-5.4 has it too
const _LLMAPI_MAX_OUTPUT_PLACEHOLDER = 4096;

// The full llmVndOaiEffort ladder: a model's 'reasoning_levels' is published only if every level is one of these.
const _llmapiEffortLevels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly DModelParameterValue<'llmVndOaiEffort'>[];

function _llmapiIsEffortLevel(level: string): level is (typeof _llmapiEffortLevels)[number] {
  return _llmapiEffortLevels.some(known => known === level);
}

function _llmapiModelFilter(model: WireLlmApiModel, now: number): boolean {
  if (_llmapiDenyIds.includes(model.id)) return false;
  // rerank, decision, OCR and transcription models have text output too, and take no chat turn
  if (model.kind && model.kind !== 'chat') return false;
  if (!model.architecture.output_modalities.includes('text')) return false;
  return !_llmapiIsPast(model.deactivated_at, now);
}

function _llmapiIsPast(date: string | null | undefined, now: number): boolean {
  return !!date && Date.parse(date) <= now; // an unreadable date is not past
}


type _Rates = NonNullable<WireLlmApiModel['providers'][number]['pricing']>;
type _RateField = 'prompt' | 'completion' | 'input_cache_read' | 'input_cache_write';

/** $/M tokens, or undefined when not quoted */
function _llmapiPerM(rate: string | null | undefined, tokensPerUnit: 1 | 1000): number | undefined {
  const value = parseFloat(rate ?? '');
  // the rounding removes the float noise of the unit change, which would read as a price change
  return Number.isFinite(value) ? parseFloat((value * 1_000_000 / tokensPerUnit).toPrecision(9)) : undefined;
}

function _llmapiChatPrice(model: WireLlmApiModel): ModelDescriptionSchema['chatPrice'] {
  const rates: _Rates | null | undefined = model.providers[0]?.pricing;
  const tiers = rates?.tiers?.length ? [...rates.tiers].sort((a, b) => (a.up_to_tokens ?? Infinity) - (b.up_to_tokens ?? Infinity)) : null;
  const hourly = rates?.schedule ? [rates.schedule.base, ...(rates.schedule.windows ?? []).map(w => w.pricing)] : [];

  function price(field: _RateField) {
    // the peak hour, so that the price is stable and never understates
    const flat = [_llmapiPerM(model.pricing[field], 1), ...hourly.map(h => _llmapiPerM(h?.[field], 1000))]
      .filter(value => value !== undefined);
    const base = flat.length ? Math.max(...flat) : undefined;
    if (!tiers) return base;

    const tiered = tiers.map((tier, i) => ({ upTo: i < tiers.length - 1 ? tier.up_to_tokens ?? null : null, price: _llmapiPerM(tier[field], 1000) }));
    return tiered.every((tier): tier is { upTo: number | null, price: number } => tier.price !== undefined) ? tiered : base;
  }

  const input = price('prompt');
  const output = price('completion');
  if (model.free || (input === 0 && output === 0)) return { input: 'free', output: 'free' };
  if (input === undefined || output === undefined) return undefined;

  const read = price('input_cache_read');
  if (read === undefined) return { input, output };

  // a write costs 1 to 2 times the input: a quote outside is something else (Gemini's storage) or a mistake
  const write = price('input_cache_write');
  const inputBase = Array.isArray(input) ? input[0].price : input;
  const isWrite = typeof write === 'number' && write >= inputBase && write <= inputBase * 2;
  return { input, output, cache: { read, ...(isWrite && { write }) } };
}


export function llmapiModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  const now = Date.now();
  return wireLlmApiListOutputSchema.parse(wireModels).data

    .filter(model => _llmapiModelFilter(model, now))

    .map((model): ModelDescriptionSchema => {

      const noStreaming = model.providers[0]?.streaming === false;
      const label = noStreaming ? `🚧 ${model.name}` : model.name;
      const providerNames = model.providers.map(p => p.providerId).join(', ');
      const description = providerNames ? `Via: ${providerNames}` : model.description;
      const contextWindow = model.context_length || null;

      // the listed output limit, unless it is the placeholder or more than half of the context
      const maxOutput = model.max_output_tokens;
      const maxCompletionTokens = maxOutput && maxOutput !== _LLMAPI_MAX_OUTPUT_PLACEHOLDER && maxOutput <= (contextWindow ?? 0) / 2 ? maxOutput : undefined;

      // capabilities: what any provider has, as the gateway routes among them
      const { providers } = model;
      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
      if (providers.some(p => p.vision) || model.architecture.input_modalities.includes('image'))
        interfaces.push(LLM_IF_OAI_Vision);
      if (providers.some(p => p.tools))
        interfaces.push(LLM_IF_OAI_Fn);
      if (providers.some(p => p.reasoning) || model.reasoning_levels?.length)
        interfaces.push(LLM_IF_OAI_Reasoning);
      if (providers.some(p => p.json_output || p.structured_outputs))
        interfaces.push(LLM_IF_OAI_Json);
      if (model.architecture.output_modalities.includes('image'))
        interfaces.push(LLM_IF_Outputs_Image);
      if (model.architecture.output_modalities.includes('audio'))
        interfaces.push(LLM_IF_Outputs_Audio);

      // effort: all or nothing, as a ladder with a level we do not know is not published in part
      const parameterSpecs: ModelDescriptionSchema['parameterSpecs'] = [];
      const effortLevels = model.reasoning_levels?.filter(_llmapiIsEffortLevel) ?? [];
      if (effortLevels.length && effortLevels.length === model.reasoning_levels?.length)
        parameterSpecs.push({ paramId: 'llmVndOaiEffort', enumValues: effortLevels });
      else if (model.supported_parameters?.includes('effort'))
        parameterSpecs.push({ paramId: 'llmVndOaiEffort' });

      // 'created' is the same date, and 0 without one
      const releasedAt = model.released_at;
      const pubDate = releasedAt && /^\d{4}-\d{2}-\d{2}$/.test(releasedAt) ? releasedAt.replaceAll('-', '') : undefined;

      return fromManualMapping(_llmapiKnownModels, model.id, model.created, undefined, {
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        ...(maxCompletionTokens ? { maxCompletionTokens } : {}),
        interfaces,
        ...(parameterSpecs.length ? { parameterSpecs } : {}),
        chatPrice: _llmapiChatPrice(model),
        pubDate,
        hidden: noStreaming || _llmapiIsPast(model.deprecated_at, now),
      });
    })

    .sort((a: ModelDescriptionSchema, b: ModelDescriptionSchema): number => {
      // split id into family prefix (first word) and the rest
      // e.g. "claude-opus-4-1-20250805" -> family="claude", rest="opus-4-1-20250805"
      const aDash = a.id.indexOf('-');
      const bDash = b.id.indexOf('-');
      const aFamily = aDash > 0 ? a.id.slice(0, aDash) : a.id;
      const bFamily = bDash > 0 ? b.id.slice(0, bDash) : b.id;
      const aRest = aDash > 0 ? a.id.slice(aDash + 1) : '';
      const bRest = bDash > 0 ? b.id.slice(bDash + 1) : '';

      // family ascending, then rest descending (newest/highest versions first)
      const familyCmp = aFamily.localeCompare(bFamily);
      if (familyCmp !== 0)
        return familyCmp;
      return bRest.localeCompare(aRest);
    });
}
