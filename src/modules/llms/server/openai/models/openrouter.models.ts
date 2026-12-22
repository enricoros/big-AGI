import * as z from 'zod/v4';

import { LLM_IF_ANT_PromptCaching, LLM_IF_Inputs_Video, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Json, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_Outputs_Audio, LLM_IF_Outputs_Image } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { OpenAIWire_API_Models_List } from '~/modules/aix/server/dispatch/wiretypes/openai.wiretypes';
import { createDebugWireLogger } from '~/server/wire';
import { fetchJsonOrTRPCThrow, TRPCFetcherError } from '~/server/trpc/trpc.router.fetchers';

import type { ListModelsAccessStatus, ModelDescriptionSchema, OrtVendorLookupResult } from '../../llm.server.types';
import { formatPubDate, fromManualMapping } from '../../models.mappings';
import { llmOrtAntLookup_ThinkingVariants } from '../../anthropic/anthropic.models';
import { GEM_IMAGE_AR_NO_EXTREMES, llmOrtGemLookup } from '../../gemini/gemini.models';
import { llmOrtMoonshotLookup } from './moonshot.models';
import { llmOrtOaiLookup } from './openai.models';
import { llmOrtMetaLookup } from './metaai.models';
import { llmOrtSakLookup } from './sakanaai.models';
import { llmOrtXaiLookup } from './xai.models';
import { llmOrtZaiLookup } from './zai.models';
import { OPENAI_API_PATHS, openAIAccess, type OpenAIAccessSchema, OPENROUTER_API_PATHS } from '../openai.access';
import { wireOpenrouterCreditsOutputSchema, wireOpenrouterKeyOutputSchema, wireOpenrouterModelsListOutputSchema } from '../wiretypes/openrouter.wiretypes';


/* <upkeep>
 * sources    GET openrouter.ai/api/v1/models, public and whole, wins. Docs: openrouter.ai/docs/<page>.md, index docs/llms.txt;
 *            openrouter.ai/models for the pages. The request side: /aix:sync-openrouter-api
 * schema     ../wiretypes/openrouter.wiretypes.ts declares what we read: compare its fields with the raw list. The wire, as
 *            measured: kb/modules/LLM-openrouter-responses.md
 * keys       OPENROUTER_API_KEY, OPENROUTER_LIMITED_KEY. None that cannot pay: the listing checker fakes /v1/key and /v1/credits
 * list       every creator's models, described by OpenRouter. We curate no rows: this file decides what shows, the order, the
 *            price shape and which creator row a model inherits from. Each run: new creators into orModelFamilyOrder, prefixes
 *            that match nothing out of orOldModelIDs. What the list gets wrong is noted where the parser corrects it. A price is
 *            the cheapest endpoint's, field for field: routing can bill more (Mistral 5 lists its contributor tier; our key
 *            is billed the zdr one). /v1/models/<id>/endpoints has them all
 * lookups    the creator's prefix picks a branch. The id loses that prefix, ':free', ':tee' and ':US' ('~' aliases go by
 *            alias_target.slug) and goes to llmOrt<Vendor>Lookup in the creator's file, which returns pubDate, interfaces and
 *            params through that file's _ORT_*_ALLOWLIST sets; _mergeLookup adds what is missing. Anthropic matches by sorted
 *            tokens, dots as dashes, without the date, and '-fast' (a resold priority tier) as its base; Gemini exact, else
 *            the first unlinked row with that prefix; OpenAI through ortOaiRefMap (a rename, or null, which drops the model),
 *            symLink, then the tiered-id inference; xAI and Moonshot through a small ref map; Sakana through the versions its
 *            unversioned ids are pinned to (_ortSakPinned), else exact, then '.0', then symLink; Meta exact, the open weights, then the oldest
 *            Standard of a bare line; Z.ai exact. DeepSeek has none, Mistral Large 4 a fixed ladder
 * breaks     a slug spelled unlike the creator's id (fix it in the creator's ref map); a creator row removed (it stays, hidden
 *            and deny-listed there, while OpenRouter lists the id); a param missing from the creator's allowlist. A miss is
 *            silent: OpenRouter's own fields, effort ladder and `created` take over. Dev builds log 'unknown <vendor> model'
 *            for Anthropic, Gemini and OpenAI
 * alive      1 token. Listed ids can be dead: 'No endpoints found', or the upstream's 404
 * probe      requests reach the creator through OpenRouter's translation, which relays the creator's 400. Native rows win over
 *            OpenRouter's reasoning fields wherever they exist
 * followers  Nous Research (nousresearch.models.ts reuses the mapper and the sort); Auto picks; the openrouter branches of
 *            openai.chatCompletions.ts (reasoning, cache_control, web tools); Draw (t2i/vendors/openrouter);
 *            llms.defs.manifest.ts, which rolls OpenRouter with each creator file above
 * tools      tools/develop/model-fingerprint: which lab made an unnamed model
 * </upkeep> */


// configuration
const DEV_DEBUG_OPENROUTER_MODELS = (Release.TenantSlug as any) === 'staging' /* ALSO IN STAGING! */ || Release.IsNodeDevBuild;
const FIXUP_MAX_OUTPUT = true;


// NOTE: this list doubles as the visibility allow-list - any model whose family prefix is NOT here is hidden by default (see `hidden` below).
const orModelFamilyOrder = [
  // Leading models/organizations (based on capabilities and popularity)
  'anthropic/', 'deepseek/', 'google/', 'openai/', 'x-ai/', 'meta/',
  // Upcoming
  'moonshotai/', 'z-ai/', 'qwen/',
  // Other major providers
  'mistralai/', 'meta-llama/', 'amazon/', 'cohere/',
  // Specialized/AI companies
  'perplexity/', 'inclusionai/', 'inception/', 'arcee-ai/', 'thinkingmachines/', 'sakana/', 'upstage/', 'nex-agi/', 'fireworks/',
  // Chinese majors (surfaced on OpenRouter directly)
  'minimax/', 'bytedance/', 'bytedance-seed/', 'tencent/', 'baidu/', 'stepfun/', 'meituan/',
  // Research/open models
  'nvidia/', 'microsoft/', 'nousresearch/', 'ibm-granite/', 'poolside/', 'xiaomi/', 'reflection/', 'prime-intellect/', 'recursive/', 'subquadratic/',
  // OpenRouter's own: shows 'openrouter/free', the router across the free models - the other routers quote no price and stay hidden
  'openrouter/',
] as const;

// llmVndMiscEffort thinking levels we expose, in canonical order ('xhigh' deliberately absent) - see llms.parameters.ts
const _MISC_EFFORTS = ['low', 'high', 'max'] as const;

// llmVndOaiEffort levels, canonical ascending order ('none' handled separately) - see llms.parameters.ts
const _OAI_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

// llmVndGemEffort levels, canonical ascending order - see llms.parameters.ts
const _GEM_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const;

// hidden by prefix
const orOldModelIDs = [
  'meta-llama/llama-3-', // Llama 3.0: matches nothing now and stays, as Meta rotates its listing; the dash keeps 3.1+ out
] as const;

// hidden: 404 unless the creator approved the user's own key, which OpenRouter then uses
const orGatedModelRe = /^(openai\/gpt-[\d.]+-cyber|anthropic\/claude-mythos)(?=[-:]|$)/;


/** '~vendor/model-latest' are OR router aliases (alias_target) - drop the '~' so they match their own family */
function _orUnalias(modelId: string): string {
  return modelId.startsWith('~') ? modelId.slice(1) : modelId;
}

export function openRouterModelFamilySortFn(a: { id: string, created?: number }, b: { id: string, created?: number }): number {
  const aPrefixIndex = orModelFamilyOrder.findIndex(prefix => _orUnalias(a.id).startsWith(prefix));
  const bPrefixIndex = orModelFamilyOrder.findIndex(prefix => _orUnalias(b.id).startsWith(prefix));

  // both known: by family, then newest first by `created` (by id, the tier name would rank older tiers above the flagship)
  if (aPrefixIndex !== -1 && bPrefixIndex !== -1) {
    if (aPrefixIndex !== bPrefixIndex)
      return aPrefixIndex - bPrefixIndex;
    if ((a.created ?? 0) !== (b.created ?? 0))
      return (b.created ?? 0) - (a.created ?? 0);
    // stable final tiebreaker for same-day releases (e.g. base vs '-fast' variants)
    return b.id.localeCompare(a.id);
  }

  // neither known: the upstream order (1 both ways would leave the order to the engine)
  if (aPrefixIndex === -1 && bPrefixIndex === -1)
    return 0;

  return aPrefixIndex !== -1 ? -1 : 1;
}

export function openRouterModelToModelDescription(wireModel: object): ModelDescriptionSchema | null {

  const { data: model, error } = wireOpenrouterModelsListOutputSchema.safeParse(wireModel);
  if (error) {
    console.warn('[DEV] openRouterModelToModelDescription: parser fail', z.prettifyError(error), wireModel);
    return null;
  }

  // ':batch' ids are async batch tiers at half price: they cannot serve chat, and would list as cheap chat models.
  // While batch stays async, keep this gate (support would be a batch job surface outside the chat list); if OpenRouter
  // makes them callable in sync, list them hidden with a '(batch)' label instead
  if (model.id.endsWith(':batch'))
    return null;

  // google/lyria-*: music, billed per song or clip with a '0' prompt price (so it would show as free); chat answers 500
  if (model.id.startsWith('google/lyria-'))
    return null;

  // '~vendor/model-latest' aliases resolve to `alias_target` for the lookups and visibility: without the '~' alone,
  // 'claude-opus-latest' matches no creator row
  const modelIdUnaliased = model.alias_target?.slug || _orUnalias(model.id);


  // -- Label --

  let label = model.name || model.id.replace('/', ' · ');


  // -- Pricing --

  const pricing = model.pricing;

  // `pricing.overrides` with `min_prompt_tokens` are long-context surcharge tiers, ascending: unfolded, long prompts would
  // cost the cheapest tier. Those with utc_start/utc_end/utc_days instead are a peak/off-peak schedule, folded as the peak
  const contextTiers = pricing.overrides?.filter((tier): tier is typeof tier & { min_prompt_tokens: number } => typeof tier.min_prompt_tokens === 'number');
  const priceTiers = contextTiers?.length ? contextTiers : undefined;
  const clockTiers = pricing.overrides?.filter(tier => tier.min_prompt_tokens === undefined && (tier.utc_start !== undefined || tier.utc_end !== undefined || tier.utc_days !== undefined));

  /** per-token price string -> our per-1M price, tiered when the model has long-context overrides */
  function _orPricePerM(field: 'prompt' | 'completion' | 'input_cache_read' | 'input_cache_write'): NonNullable<ModelDescriptionSchema['chatPrice']>['input'] {
    const basePrice = pricing[field];
    if (basePrice === undefined) return undefined;
    let baseValue = parseFloat(basePrice) * 1000 * 1000;
    if (isNaN(baseValue)) return undefined;
    // `pricing.*` is the price of the current clock window (deepseek-v4-pro-0813 listed its off-peak half): take the peak,
    // so the price is stable and never understates, as on the native DeepSeek rows
    if (clockTiers?.length)
      for (const tier of clockTiers) {
        const tierPrice = tier[field];
        const peakValue = tierPrice === undefined ? NaN : parseFloat(tierPrice) * 1000 * 1000;
        if (!isNaN(peakValue) && peakValue > baseValue) baseValue = peakValue;
      }
    if (!priceTiers) return baseValue;
    // 'upTo' is the tier's inclusive upper bound, i.e. where the next tier's `min_prompt_tokens` starts
    let value = baseValue;
    const tieredValues = priceTiers.map((tier, index) => {
      const tierPrice = tier[field];
      if (tierPrice !== undefined) value = parseFloat(tierPrice) * 1000 * 1000;
      return { upTo: priceTiers[index + 1]?.min_prompt_tokens ?? null, price: value };
    });
    return tieredValues.every(tier => tier.price === baseValue) ? baseValue
      : [{ upTo: priceTiers[0].min_prompt_tokens, price: baseValue }, ...tieredValues];
  }

  const inputPrice = _orPricePerM('prompt');
  const outputPrice = _orPricePerM('completion');
  const cacheWritePrice = _orPricePerM('input_cache_write');
  const cacheReadPrice = _orPricePerM('input_cache_read');

  // router ids (openrouter/auto, fusion, ..., nvidia/switchyard, typesafe/jev-router) quote '-1': the price is known only
  // after routing. No price: -1 would read as -$1,000,000/M, and 'free' would be wrong
  const isPostRoutingPrice = typeof inputPrice === 'number' && inputPrice < 0;

  const chatPrice: ModelDescriptionSchema['chatPrice'] | undefined = isPostRoutingPrice ? undefined : {
    input: inputPrice || 'free',
    output: outputPrice || 'free',
  };

  if (chatPrice) {
    // one cache shape: write only when quoted (OpenAI 5.6+, Anthropic). A quoted 1h write marks the base write as the
    // 5-minute TTL our ephemeral breakpoints buy (Anthropic, billed at that rate, probed)
    if (cacheReadPrice)
      chatPrice.cache = { read: cacheReadPrice, ...(cacheWritePrice && { write: cacheWritePrice, ...(pricing.input_cache_write_1h && { duration: 300 }) }) };
    // OR quotes web search $ per call; we keep $ per 1K
    const webSearchPerCall = parseFloat(pricing.web_search ?? '');
    if (webSearchPerCall > 0)
      chatPrice.tools = { webSearch: webSearchPerCall * 1000 };
  }

  // -- Pricing: free --
  const seemsFree = chatPrice?.input === 'free' && chatPrice.output === 'free';
  if (seemsFree)
    label += ' · 🎁';


  // -- Context windows --
  const contextWindow = model.context_length || null; // API value; null (not a guess) when absent
  let maxCompletionTokens = model.top_provider.max_completion_tokens || undefined;

  // the listed max output can equal the context window: above half of it, it is not believed
  if (FIXUP_MAX_OUTPUT && maxCompletionTokens && contextWindow !== null && (maxCompletionTokens > contextWindow * 0.5)) {
    maxCompletionTokens = undefined;
  }

  // -- Interfaces --
  const interfaces: ModelDescriptionSchema['interfaces'] = [
    LLM_IF_OAI_Chat,
  ];

  // input: vision
  if (model.architecture?.input_modalities?.includes('image'))
    interfaces.push(LLM_IF_OAI_Vision);
  // input: video, which the chatCompletions adapter sends as OpenRouter's 'video_url'. Gemini only: many models list
  // `video`, but with a YouTube URL (one model per family) only Gemini read it; the others errored upstream or dropped
  // it silently (MiniMax: empty answer, 26 prompt tokens). Re-probe before widening
  if (model.architecture?.input_modalities?.includes('video') && model.id.includes('gemini'))
    interfaces.push(LLM_IF_Inputs_Video);

  // output: image - not for the `openrouter/*` routers: the catalog lists `["text","image"]` for Auto, but asking
  // for `modalities: [..., "image"]` is a 404 "No endpoints found"; without it they route freely
  if (model.architecture?.output_modalities?.includes('image') && !model.id.startsWith('openrouter/'))
    interfaces.push(LLM_IF_Outputs_Image);
  // output: audio
  if (model.architecture?.output_modalities?.includes('audio'))
    interfaces.push(LLM_IF_Outputs_Audio);

  // FC
  if (model.supported_parameters?.includes('tools'))
    interfaces.push(LLM_IF_OAI_Fn);
  // Json
  if (model.supported_parameters?.includes('response_format') || model.supported_parameters?.includes('structured_outputs'))
    interfaces.push(LLM_IF_OAI_Json);
  // Reasoning
  if (model.supported_parameters?.includes('reasoning'))
    interfaces.push(LLM_IF_OAI_Reasoning);

  // Prompt caching, by the prices quoted (probed):
  // - a quoted cache write, where breakpoints control caching (Anthropic, Qwen: no breakpoints, no caching): explicit
  //   breakpoints - the client emits meta_cache_control hints and the chatCompletions adapter stamps cache_control
  // - a read price only (Grok, DeepSeek, Moonshot, older OpenAI, ...): automatic upstream caching, informational tag only
  // - google/ gets no breakpoints: explicit Gemini caching through OpenRouter double-counts prompt tokens (it costs more
  //   than no cache), and implicit caching was not seen through OpenRouter
  // - openai/ gets none: GPT-5.6+ writes to the paid cache without cache_control, so a toggle would be fake; the
  //   cache_write_tokens usage gives the right cost anyway
  // - meta/ gets none: Muse caches automatically, and the quoted write is not billed (muse-ember: cache hits without
  //   cache_control, cache_write_tokens 0)
  if (cacheWritePrice && !modelIdUnaliased.startsWith('google/') && !modelIdUnaliased.startsWith('openai/') && !modelIdUnaliased.startsWith('meta/'))
    interfaces.push(LLM_IF_ANT_PromptCaching);
  else if (cacheReadPrice || model.pricing?.input_cache_read !== undefined)
    interfaces.push(LLM_IF_OAI_PromptCaching);


  // -- Parameters --

  const parameterSpecs: ModelDescriptionSchema['parameterSpecs'] = [
    { paramId: 'llmVndOrtWebSearch' }, // every model: the server tool on tool-capable endpoints, the legacy plugin elsewhere (see Web tools below)
  ] as const;

  // -- Vendor parameter & interface inheritance --
  // the creator's id: without the prefix, ':free', ':tee' (the same weights on confidential-computing hosts: Kimi K3 and
  // K3.1 Pro honor the creator's levels there) and ':US' (listed by Nous). Not every suffix: a ref map can deny a variant
  // by its full id
  const llmRef = modelIdUnaliased.replace(/^[^/]+\//, '').replace(/:(free|tee|US)$/, '');
  let pubDate: string | undefined;

  const _mergeLookup = (lookup: OrtVendorLookupResult | undefined) => {
    if (lookup?.pubDate !== undefined)
      pubDate = lookup.pubDate;
    if (lookup?.interfaces)
      for (const iface of lookup.interfaces)
        if (!interfaces.includes(iface))
          interfaces.push(iface);
    if (lookup?.parameterSpecs)
      for (const param of lookup.parameterSpecs)
        if (!parameterSpecs.some(p => p.paramId === param.paramId))
          parameterSpecs.push(param);
  };

  switch (true) {

    /**
     * Anthropic: the lookup returns the thinking flavor, which openRouterInjectVariants splits into a thinking variant and
     * a base. A 0-day model gets the thinking budget
     */
    case modelIdUnaliased.startsWith('anthropic/'):
      // '-fast' is Anthropic's priority service tier resold as a twin id (2x price, same model): look up the base
      const antLookup = llmOrtAntLookup_ThinkingVariants(llmRef.replace(/-fast$/, ''));
      _mergeLookup(antLookup);

      if (DEV_DEBUG_OPENROUTER_MODELS && !antLookup)
        console.log('[DEV] openRouterModelToModelDescription: unknown Anthropic model:', model.id);

      // 0-day, unknown models only. OpenRouter accepts effort on every Claude, as it translates it; the native rows say
      // which take it, and Fable/Mythos 5+ think adaptively, without a budget param: known rows are not given one
      const isAntUnknown = !antLookup;
      if (isAntUnknown && interfaces.includes(LLM_IF_OAI_Reasoning) && !parameterSpecs.some(p => p.paramId === 'llmVndAntThinkingBudget')) {
        DEV_DEBUG_OPENROUTER_MODELS && console.log('[DEV] openRouterModelToModelDescription: unknown Anthropic reasoning model:', model.id);
        parameterSpecs.push({ paramId: 'llmVndAntThinkingBudget' }); // configurable thinking budget
        if (!parameterSpecs.some(p => p.paramId === 'llmVndAntEffort'))
          parameterSpecs.push({ paramId: 'llmVndAntEffort', enumValues: ['low', 'medium', 'high', 'xhigh', 'max'] }); // tunneled via OpenRouter's `verbosity` field
      }

      // Claude 5 thinks by default through OpenRouter (probed: sonnet-5 spends reasoning tokens with no `reasoning` field,
      // 4.8 and older none), and Fable 5.x refuses reasoning.enabled=false ('Reasoning is mandatory for this endpoint').
      // A non-thinking twin would reason and bill without the brain icon: drop the budget spec, so these ship as one
      // always-thinking entry, as their native rows. Haiku 5.5 thinks by default too (48 reasoning tokens with no field),
      // and OpenRouter does not mark it `default_enabled`: a visible native Thinking switch (initialValue -1) says the same.
      // Revisit if the adapter sends reasoning.enabled=false for the base variant: Sonnet 5 would get a real twin
      const isNativeThinkingOnByDefault = !!antLookup?.parameterSpecs?.some(p => p.paramId === 'llmVndAntThinkingBudget' && p.initialValue === -1 && !p.hidden);
      if (model.reasoning?.mandatory || model.reasoning?.default_enabled || isNativeThinkingOnByDefault) {
        const budgetIndex = parameterSpecs.findIndex(p => p.paramId === 'llmVndAntThinkingBudget');
        if (budgetIndex !== -1)
          parameterSpecs.splice(budgetIndex, 1);
      }
      break;

    case modelIdUnaliased.startsWith('google/'):
      const gemLookup = llmOrtGemLookup(llmRef);
      _mergeLookup(gemLookup);

      if (DEV_DEBUG_OPENROUTER_MODELS && !gemLookup && ['google/gemma-', 'google/gemini-2.5-pro-preview-05-06'].every(silence => !model.id.startsWith(silence)))
        console.log('[DEV] openRouterModelToModelDescription: unknown Gemini model:', model.id);

      // 0-day, unknown models only. OpenRouter accepts effort on every Gemini, as it translates it; natively a generation
      // takes thinkingLevel or thinkingBudget
      if (interfaces.includes(LLM_IF_OAI_Reasoning) && !parameterSpecs.some(p => p.paramId === 'llmVndGeminiThinkingBudget' || p.paramId === 'llmVndGemEffort')) {
        // OR's `supported_efforts` where it gives a ladder (it equals the native one on the indexed Gemini 3.x/4 text models),
        // e.g. gemini-omni-1.x-flash: low|high; else the latest known Gemini effort (thinking) levels superset
        const orGemLadder = _GEM_EFFORTS.filter(e => model.reasoning?.supported_efforts?.includes(e));
        parameterSpecs.push({ paramId: 'llmVndGemEffort', ...(orGemLadder.length >= 2 && { enumValues: orGemLadder }) });
      }

      // 0-day: Gemini image generation params. No image size, for now: with it, the image returned was over 16MB and
      // overflowed the Zod parser ('Maximum call stack size exceeded')
      if (interfaces.includes(LLM_IF_Outputs_Image) && !parameterSpecs.some(p => p.paramId === 'llmVndGeminiAspectRatio' || p.paramId === 'llmVndGeminiImageSize')) {
        DEV_DEBUG_OPENROUTER_MODELS && console.log(`[DEV] openRouterModelToModelDescription: tagging ${gemLookup ? 'KNOWN' : 'unknown'} Gemini image output model:`, model.id);
        parameterSpecs.push({ paramId: 'llmVndGeminiAspectRatio', enumValues: GEM_IMAGE_AR_NO_EXTREMES }); // unknown model: only the ratios every Gemini image model takes
      }
      break;

    case modelIdUnaliased.startsWith('openai/'):
      const oaiLookup = llmOrtOaiLookup(llmRef);
      if (oaiLookup === null) return null; // denied in the OpenAI ref map
      _mergeLookup(oaiLookup);

      if (DEV_DEBUG_OPENROUTER_MODELS && !oaiLookup && !model.id.startsWith('openai/gpt-oss'))
        console.log('[DEV] openRouterModelToModelDescription: unknown OpenAI model:', model.id);

      // 0-day, unknown models only: OR's `supported_efforts` ladder, as in the generic branch. Mandatory ids 400 on 'none'
      // ("Reasoning is mandatory"), and fixed-effort ids (gpt-5-pro: ['high']) get no control
      if (interfaces.includes(LLM_IF_OAI_Reasoning) && !parameterSpecs.some(p => p.paramId === 'llmVndOaiEffort')) {
        const orOaiLadder = _OAI_EFFORTS.filter(e => model.reasoning?.supported_efforts?.includes(e));
        if (orOaiLadder.length >= 2)
          parameterSpecs.push({ paramId: 'llmVndOaiEffort', enumValues: model.reasoning?.mandatory ? orOaiLadder : ['none', ...orOaiLadder] });
        else if (!model.reasoning?.mandatory)
          parameterSpecs.push({ paramId: 'llmVndOaiEffort' }); // latest known OpenAI effort levels superset
      }
      break;

    case modelIdUnaliased.startsWith('x-ai/') || modelIdUnaliased.startsWith('moonshotai/') || modelIdUnaliased.startsWith('z-ai/') || modelIdUnaliased.startsWith('deepseek/') || modelIdUnaliased.startsWith('sakana/') || modelIdUnaliased.startsWith('meta/'):
      // inherit native truth (pubDate + real effort ladders): OR's own reasoning fields and `created` are unreliable here
      if (modelIdUnaliased.startsWith('x-ai/'))
        _mergeLookup(llmOrtXaiLookup(llmRef));
      else if (modelIdUnaliased.startsWith('moonshotai/'))
        _mergeLookup(llmOrtMoonshotLookup(llmRef));
      else if (modelIdUnaliased.startsWith('z-ai/'))
        _mergeLookup(llmOrtZaiLookup(llmRef));
      else if (modelIdUnaliased.startsWith('sakana/'))
        _mergeLookup(llmOrtSakLookup(llmRef));
      else if (modelIdUnaliased.startsWith('meta/'))
        _mergeLookup(llmOrtMetaLookup(llmRef));

      // 0-day: a reasoning model without an inherited effort spec (either kind, or a second control stacks) gets one;
      // not mandatory models, where on/off means nothing
      if (interfaces.includes(LLM_IF_OAI_Reasoning) && !parameterSpecs.some(p => p.paramId === 'llmVndMiscEffort' || p.paramId === 'llmVndOaiEffort')
        && !model.reasoning?.mandatory) {
        // On/off, pinned: the shared llmVndMiscEffort registry has 'max' (native DeepSeek V4), unverified on these models
        // (OpenRouter takes reasoning.effort='max', see openai.chatCompletions.ts).
        // DeepSeek is the exception: OR's supported_efforts is right there, and tells the dated flash 0731 and pro 0813
        // (max/high/low) from the April ids (xhigh/high: on/off). For the others it is wrong: it omits xhigh for grok-4.3,
        // reports [xhigh, high] for GLM, whose ladder is none/high/max, and xhigh+medium for Qwen, Meta and ByteDance,
        // which llmVndMiscEffort cannot express
        const orEfforts = modelIdUnaliased.startsWith('deepseek/') ? model.reasoning?.supported_efforts : undefined;
        const derived = _MISC_EFFORTS.filter(e => orEfforts?.includes(e));
        parameterSpecs.push({
          paramId: 'llmVndMiscEffort',
          // empty list means "no information" -> binary fallback, never "no efforts". 'none' is safe: mandatory never gets here.
          enumValues: !derived.length ? ['none', 'high'] : ['none', ...derived],
        });
      }
      // 0-day, mandatory: no native row and no on/off would leave no reasoning control (x-ai/grok-4.7, z-ai/glm-5.3-flashx
      // at their debut). OR accepts its own ladder on these (probed on both): offer it, as the generic branch does
      else if (interfaces.includes(LLM_IF_OAI_Reasoning) && model.reasoning?.mandatory && !parameterSpecs.some(p => p.paramId === 'llmVndMiscEffort' || p.paramId === 'llmVndOaiEffort')) {
        const orMandatoryLadder = _OAI_EFFORTS.filter(e => model.reasoning?.supported_efforts?.includes(e));
        if (orMandatoryLadder.length >= 2)
          parameterSpecs.push({ paramId: 'llmVndOaiEffort', enumValues: orMandatoryLadder });
      }
      break;

    // Mistral Large 4: OR lists efforts ['high','none'], but upstream 400s on 'none' ("supported values: [high, low, medium]"),
    // which the generic fallback below would offer as Off: the native ladder (mistral.models.ts)
    case modelIdUnaliased.startsWith('mistralai/mistral-large-4-0'):
      if (interfaces.includes(LLM_IF_OAI_Reasoning))
        parameterSpecs.push({ paramId: 'llmVndOaiEffort', enumValues: ['low', 'medium', 'high'] });
      break;

    default:
      // 0-day: reasoning models of creators without a lookup. The adapter (openai.chatCompletions.ts) sends OpenRouter's
      // `reasoning: { enabled, effort }`: 'none' -> enabled:false, a level -> enabled:true + effort, unset -> no field.
      // Only where no reasoning control is present, so a creator's own is never doubled or overridden
      if (interfaces.includes(LLM_IF_OAI_Reasoning) && !parameterSpecs.some(p =>
        p.paramId === 'llmVndMiscEffort'
        || p.paramId === 'llmVndAntEffort' || p.paramId === 'llmVndAntThinkingBudget'
        || p.paramId === 'llmVndGemEffort' || p.paramId === 'llmVndGeminiThinkingBudget'
        || p.paramId === 'llmVndOaiEffort',
      )) {
        // OR's per-model `supported_efforts` where it exists: the only source for these families. On/off would offer
        // 'high' to ladders without it (qwen3.8-27b: xhigh/medium/low, nemotron-3-super: medium/low) and nothing to the
        // mandatory ones. llmVndOaiEffort spans minimal..max, so the ladder survives. 'none' only where reasoning is not
        // mandatory (mandatory models 400 on it)
        const orLadder = _OAI_EFFORTS.filter(e => model.reasoning?.supported_efforts?.includes(e));
        if (orLadder.length >= 2)
          parameterSpecs.push({ paramId: 'llmVndOaiEffort', enumValues: model.reasoning?.mandatory ? orLadder : ['none', ...orLadder] });
        else if (!model.reasoning?.mandatory)
          // no usable ladder: the shared on/off/Default toggle, not where reasoning is mandatory
          parameterSpecs.push({ paramId: 'llmVndMiscEffort', enumValues: ['none', 'high'] });
      }
      break;
  }


  // ':free' tiers are thinner than their paid twin (glm-5.2:free has no tool endpoints): OR's per-endpoint
  // `supported_parameters` wins over an Fn interface inherited from the native rows, in every vendor branch - the web
  // tools below and the client's plugin fallback both read the merged interface
  if (model.supported_parameters && !model.supported_parameters.includes('tools')) {
    const fnIndex = interfaces.indexOf(LLM_IF_OAI_Fn);
    if (fnIndex !== -1) interfaces.splice(fnIndex, 1);
  }

  // 'none' 400s where OR marks reasoning mandatory (verified: grok-4.5, grok-4.20-multi-agent, grok-build-0.1),
  // and that holds in every vendor branch (gemini-3.5/3.6-flash, gpt-5.x-pro/-codex, claude-fable-5, ...), so
  // the strip runs on the merged specs. Replace, don't mutate - specs may be shared with the native rows
  if (model.reasoning?.mandatory)
    parameterSpecs.forEach((spec, i) => {
      if ((spec.paramId === 'llmVndOaiEffort' || spec.paramId === 'llmVndMiscEffort') && spec.enumValues?.includes('none'))
        parameterSpecs[i] = { ...spec, enumValues: spec.enumValues.filter(v => v !== 'none') };
    });


  // -- Web tools --

  // The server tools need a tool-capable endpoint (aix.wiretypes.openrouter.ts): those models get fetch and the
  // advanced options; the others keep the legacy 'web' plugin, a plain on/off since the plugin takes no engine or limits
  if (interfaces.includes(LLM_IF_OAI_Fn))
    parameterSpecs.push({ paramId: 'llmVndOrtWebFetch' }, { paramId: 'llmVndOrtWebToolsAdvanced' });
  else
    parameterSpecs.forEach((spec, i) => {
      if (spec.paramId === 'llmVndOrtWebSearch')
        parameterSpecs[i] = { ...spec, enumValues: ['auto'] };
    });


  // -- Hidden --

  // hidden: hide by default older models, gated models, models not in known families, and routers (unknown model, price
  // and capabilities until routed); match with startsWith for both orOldModelIDs and orModelFamilyOrder
  const hidden = orOldModelIDs.some(prefix => modelIdUnaliased.startsWith(prefix))
    || orGatedModelRe.test(modelIdUnaliased)
    || !orModelFamilyOrder.some(prefix => modelIdUnaliased.startsWith(prefix))
    || isPostRoutingPrice
    || !!model.expiration_date; // deprecated upstream, with a removal date


  // -- pubDate fallback --

  // no inherited pubDate: OpenRouter's `created`, its index date, at day precision. The creator's pubDate always wins
  if (pubDate === undefined && model.created)
    pubDate = formatPubDate(model.created);


  return fromManualMapping([], model.id, model?.created, undefined, {
    idPrefix: model.id,
    label,
    ...(pubDate !== undefined && { pubDate }),
    description: model.description?.length > 280 ? model.description.slice(0, 277) + '...' : model.description,
    contextWindow,
    maxCompletionTokens,
    interfaces,
    ...(chatPrice !== undefined && { chatPrice }),
    hidden,
    parameterSpecs,
  });
}

// -- Listing --

/** What a listing fetches */
export type OpenRouterListing = {
  wireModels: OpenAIWire_API_Models_List.Response['data'];
  accessStatus?: ListModelsAccessStatus; // set when the key can call the free models only
};

/**
 * Why the key can call the free models only, if so, read from the answer of the key endpoint:
 * - the key has a spending limit of zero: priced models answer 403 'Key limit exceeded', or
 * - it is a free key: its account never bought credits (402), unless it shows access: usage through its own provider
 *   keys, or a balance (granted credits), read from the credits endpoint. An answer that cannot be read does not show access.
 * A limit that is used up and a paid account at zero both pay again, after a reset or a top-up: they do not count.
 */
async function _openRouterFreeModelsOnly(access: OpenAIAccessSchema, key: z.infer<typeof wireOpenrouterKeyOutputSchema>['data'] | undefined): Promise<ListModelsAccessStatus['freeModelsOnly']> {
  if (key?.limit === 0) return 'key-limit-zero';
  if (key?.is_free_tier !== true || (key.byok_usage ?? 0) > 0) return undefined;
  const { headers, url } = openAIAccess(access, null, OPENROUTER_API_PATHS.credits);
  const credits = wireOpenrouterCreditsOutputSchema.safeParse(
    await fetchJsonOrTRPCThrow({ url, headers, name: 'OpenAI/Openrouter', signal: AbortSignal.timeout(5000) }).catch(() => undefined),
  ).data?.data;
  return credits && credits.total_credits - credits.total_usage > 0 ? undefined : 'free-tier';
}

/**
 * The list is public and loads with any key, so a wrong key would first fail in chat: the key endpoint is asked beside
 * it, and its 401 alone fails the listing - no other answer, error or delay of it counts. Its answer also tells a key
 * that can call the free models only.
 */
export async function openRouterFetchListing(access: OpenAIAccessSchema, signal?: AbortSignal): Promise<OpenRouterListing> {
  const _wire = createDebugWireLogger('LLMs/OpenRouter');

  const list = openAIAccess(access, null, OPENAI_API_PATHS.models);
  const key = openAIAccess(access, null, OPENROUTER_API_PATHS.key);

  _wire?.logRequest('GET', list.url, list.headers);
  const [wireList, keyAnswer] = await Promise.all([
    fetchJsonOrTRPCThrow<OpenAIWire_API_Models_List.Response>({ url: list.url, headers: list.headers, name: 'OpenAI/Openrouter', signal }),
    fetchJsonOrTRPCThrow({ url: key.url, headers: key.headers, name: 'OpenAI/Openrouter', signal: AbortSignal.timeout(5000) })
      .catch(error => error instanceof TRPCFetcherError && error.httpStatus === 401 ? error : undefined),
  ]);
  if (keyAnswer instanceof TRPCFetcherError) throw keyAnswer;
  _wire?.logResponse(wireList);

  const keyData = wireOpenrouterKeyOutputSchema.safeParse(keyAnswer).data?.data; // an answer of another shape tells nothing
  const freeModelsOnly = await _openRouterFreeModelsOnly(access, keyData);
  return {
    wireModels: wireList?.data || [],
    ...(freeModelsOnly && { accessStatus: { freeModelsOnly, freeRequestsPerDay: keyData?.free_model_daily_requests?.limit } }),
  };
}

/**
 * The most the output limit of a model starts at. OpenRouter prices the limit that is sent against the balance before
 * the request runs (HTTP 402 when it does not fit) and holds it while the request runs, so a start at the model's
 * ceiling asks the most credit of every request. This is the budget OpenRouter itself applies on most models when no
 * limit is sent. The user can raise the limit to the ceiling.
 */
const _OPENROUTER_INITIAL_RESPONSE_TOKENS_CAP = 65_536;

export function openRouterListingToModelDescriptions(listing: OpenRouterListing): ModelDescriptionSchema[] {
  return listing.wireModels
    // unique ids, sorted by id: the order the family sort starts from, and keeps where it has no opinion
    .filter((model, index, models) => models.findIndex(m => m.id === model.id) === index)
    .sort((a, b) => a.id.localeCompare(b.id))
    .sort(openRouterModelFamilySortFn)
    .map(openRouterModelToModelDescription)
    .filter(desc => !!desc)
    .map((desc): ModelDescriptionSchema => ({ ...desc, initialResponseTokensCap: _OPENROUTER_INITIAL_RESPONSE_TOKENS_CAP }))
    // a key that can call the free models only lists the priced ones hidden: they stay in the list, with the user's settings and own show/hide choice
    .map(desc => !listing.accessStatus?.freeModelsOnly || (desc.chatPrice?.input === 'free' && desc.chatPrice.output === 'free') ? desc : { ...desc, hidden: true })
    .reduce(openRouterInjectVariants, []);
}


/**
 * Variants by model properties (creator prefix, interfaces), not by a static map as createVariantInjector() in
 * llm.server.variants.ts: OpenRouter mixes creators. Claude models with a thinking budget get a thinking variant and a base.
 */
export function openRouterInjectVariants(models: ModelDescriptionSchema[], model: ModelDescriptionSchema): ModelDescriptionSchema[] {

  if (model.id.includes('anthropic/') && model.interfaces.includes(LLM_IF_OAI_Reasoning) && model.parameterSpecs?.some(p => p.paramId === 'llmVndAntThinkingBudget')) {

    const isAdaptive = !!model.parameterSpecs?.find(p => p.paramId === 'llmVndAntThinkingBudget' && p.initialValue === -1);
    const thinkingVariant: ModelDescriptionSchema = {
      ...model,
      idVariant: '::thinking',
      label: `${model.label.replace(' (thinking)', '')} ${isAdaptive ? '(Adaptive)' : '(thinking)'}`,
      description: `(configurable thinking) ${model.description}`,
    };
    models.push(thinkingVariant);

    // base model: no reasoning interface (no brain icon), and no thinking budget param at all, rather than one at null
    const nonThinkingModel: ModelDescriptionSchema = {
      ...model,
      interfaces: model.interfaces.filter(i => i !== LLM_IF_OAI_Reasoning),
      parameterSpecs: model.parameterSpecs?.filter(p => p.paramId !== 'llmVndAntThinkingBudget'),
    };
    models.push(nonThinkingModel);

    return models;
  }

  models.push(model);
  return models;
}
