import { DModelInterfaceV1, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_Outputs_Audio } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { formatPubDate, fromManualMapping, llmsDefineManualMappings } from '../../models.mappings';

import { wireNovitaListOutputSchema, WireNovitaModel } from '../wiretypes/novita.wiretypes';


/* <upkeep>
 * sources    api.novita.ai/openai/v1/models describes each model, prices included, and answers without a key
 *            novita.ai/pricing lists what is served. Its page source embeds the site catalog, which knows more than the
 *            listing: model_released_at (the creator's date, on half the rows), offline_at, discount, the cache write
 *            rates for 30m and 1h, max_output_tokens_thinking
 *            docs.novita.ai/llms-full.txt has the changelog: retirements are announced there, with date and replacement
 * remove     a row that names no chat/completions endpoint is dropped by the filter. A non-chat family that names it, or a
 *            test row, goes on the deny list. A test row is missing from novita.ai/pricing and from the site catalog, and
 *            its page novita.ai/models/llm/<slug> is not found
 * retired    no row past its announced date is listed: the listing drops them, and nothing is left to do here
 * </upkeep> */


// --- Novita Model ID inference (auto-derived from _novitaKnownModels) ---
export type LlmsNovitaModelId = typeof _novitaKnownModels[number]['idPrefix'];


export function novitaHeuristic(hostname: string) {
  return hostname.includes('novita.ai');
}


const _novitaKnownModels = llmsDefineManualMappings([]);

const _novitaDenyListContains: string[] = [
  // listed by the API only, priced as glm-5.3-flash: not on novita.ai/pricing, not in the site catalog, no model page
  'glm-5.3-flash-z-ai',
];


function _prettyModelId(model: WireNovitaModel): string {
  if (model.display_name)
    return model.display_name;

  // 'deepseek/deepseek-v3-0324' => 'Deepseek V3 0324'
  return model.id
    .replace(/^[^/]+\//, '')
    .replaceAll(/[_-]/g, ' ')
    .split(' ')
    .map(piece => {
      if (piece.match(/^\d+(\.\d+)*$/)) return piece;
      if (piece.toLowerCase() === 'ai') return 'AI';
      if (piece.match(/^v\d/i)) return piece.toUpperCase();
      return piece.charAt(0).toUpperCase() + piece.slice(1).toLowerCase();
    })
    .join(' ')
    .trim();
}

/** USD per 1M tokens from hundredths of a cent; 'is_tiered_billing' rows fold their input-length tiers into { upTo, price }[] */
function _novitaTieredPrice(model: WireNovitaModel, field: 'prompt' | 'completion' | 'input_cache_read' | 'input_cache_write', flat: number | undefined) {
  const flatUsd = flat === undefined ? undefined : flat / 10000;
  const tiers = model.is_tiered_billing ? model.tiered_billing_configs : undefined;
  if (!tiers?.length) return flatUsd;
  const usd: { upTo: number | null, price: number }[] = [];
  for (const [i, tier] of tiers.entries()) {
    const upTo = i === tiers.length - 1 ? null : tier.max_tokens;
    const price = tier.pricing?.[field]?.price_per_m;
    if (upTo === undefined || price === undefined) return flatUsd;
    usd.push({ upTo, price: price / 10000 });
  }
  return usd.every(t => t.price === usd[0].price) ? usd[0].price : usd;
}


export function novitaModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  const parsed = wireNovitaListOutputSchema.parse(wireModels);

  // image models are listed as 'chat' too, but name no endpoints: they answer on /images/generations (ming-image-0.1-*).
  // Checked only while the listing names endpoints at all, so that a dropped field does not empty the list
  const listsEndpoints = parsed.data.some(model => model.endpoints?.length);

  return parsed.data
    .filter((model) => {
      // status 4 is a retired row; an unknown status stays in
      if (model.status === 4)
        return false;

      if (model.model_type && model.model_type !== 'chat')
        return false;

      if (listsEndpoints && !model.endpoints?.includes('chat/completions'))
        return false;

      return !_novitaDenyListContains.some(denied => model.id.toLowerCase().includes(denied));
    })

    .map((model): ModelDescriptionSchema => {
      const label = _prettyModelId(model);

      let description = model.description || '';
      if (description.length > 200)
        description = description.slice(0, 200) + '...';

      // API value or null, never a guess; no '[?]' marker: the model_type and endpoints filters prove chat (llmsLabelUncurated)
      const contextWindow = model.context_size || null;

      const maxCompletionTokens = model.max_output_tokens || undefined;

      const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];

      const features = model.features || [];
      if (features.includes('function-calling'))
        interfaces.push(LLM_IF_OAI_Fn);
      if (features.includes('reasoning'))
        interfaces.push(LLM_IF_OAI_Reasoning);
      if (features.includes('structured-outputs'))
        interfaces.push(LLM_IF_OAI_Json);

      const inputModalities = model.input_modalities || [];
      if (inputModalities.includes('image'))
        interfaces.push(LLM_IF_OAI_Vision);

      const outputModalities = model.output_modalities || [];
      if (outputModalities.includes('audio'))
        interfaces.push(LLM_IF_Outputs_Audio);

      // a cache read price gets the caching tag, which is informational: the docs call caching automatic, not probed on
      // the rows that quote a write. That is the rate of a 5-minute entry (novita.ai/pricing); 30m and 1h have no field here
      const cacheRead = _novitaTieredPrice(model, 'input_cache_read', model.pricing?.input_cache_read?.price_per_m);
      const cacheWrite = _novitaTieredPrice(model, 'input_cache_write', model.pricing?.input_cache_write?.price_per_m);
      const chatPrice = (model.input_token_price_per_m !== undefined && model.output_token_price_per_m !== undefined)
        ? {
          input: _novitaTieredPrice(model, 'prompt', model.input_token_price_per_m),
          output: _novitaTieredPrice(model, 'completion', model.output_token_price_per_m),
          ...(cacheRead !== undefined && { cache: { read: cacheRead, ...(cacheWrite !== undefined && { write: cacheWrite, duration: 300 }) } }),
        }
        : undefined;
      if (chatPrice?.cache)
        interfaces.push(LLM_IF_OAI_PromptCaching);

      const md = fromManualMapping(_novitaKnownModels, model.id, model.created, undefined, {
        idPrefix: model.id,
        label,
        description,
        contextWindow,
        maxCompletionTokens,
        interfaces,
        chatPrice,
        hidden: false,
      });

      // 'created' is Novita's listing date, not the creator's release, which the listing does not carry: days after a
      // day-0 release, months for a back-catalog add (qwen3-vl-plus: five). An editorial pubDate wins.
      if (md.pubDate === undefined && md.created)
        md.pubDate = formatPubDate(md.created);

      return md;
    })

    .sort((a: ModelDescriptionSchema, b: ModelDescriptionSchema): number => {
      if (a.created !== b.created)
        return (b.created || 0) - (a.created || 0);
      return a.id.localeCompare(b.id);
    });
}
