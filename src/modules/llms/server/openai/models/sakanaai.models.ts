import * as z from 'zod/v4';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Responses, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { serverCapitalizeFirstLetter } from '~/server/wire';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters';

import type { ModelDescriptionSchema, OrtVendorLookupResult } from '../../llm.server.types';

import { fromManualMapping, llmsDefineManualMappings, llmsLabelUncurated } from '../../models.mappings';


/* <lineup>
 * Fugu         Fugu                                    no versions: the announced 'fugu-v1.0' 404s. Billed at the routed
 *                                                      model's rate, unpublished, until fixed rates start on 2027-01-05
 * Ultra        20260615 = v1.0 -> v1.1 -> v2.0         two price tiers, at 272K input; the pricing page names v2.0 only
 * Max          v1.0 -> v2.0                            flat price, lower on v2.0
 * Cyber        Cyber                                   no versions; approval per key, pay-as-you-go only
 * Namazu       v1.0                                    pay-as-you-go only
 *
 * Fugu, all    orchestrators over a pool of models, 1M context. Effort high or xhigh: 'max' is accepted and documented as
 *              xhigh, anything else 400s; unset is xhigh on Ultra and high on Fugu, by the docs. Temperature is accepted and
 *              ignored. Hosted web_search and web_fetch; code_interpreter 400s. Images in
 * Max v2.0     xhigh and 'max' reason alike, about three times as much as high; unset is high
 * Ultra v1.1   the one Fugu whose 'max' the docs call a level of its own. Unproven: alike on an easy prompt, and on a hard
 *              one both ran from 8 to over 15 minutes, 'max' not clearly longer. Not offered
 * Namazu       not an orchestrator: Kimi K2.6 adapted for Japanese. Thinking on or off: 'none' turns it off, the levels
 *              minimal to max behave as one, and the usage has no reasoning split. Hosted web_search and code_interpreter;
 *              web_fetch 400s. Prompt and output share the 262144 tokens. Images in
 * </lineup> */

/* <upkeep>
 * sources    console.sakana.ai/models, /pricing and /get-started, whose Codex catalog gives the context and levels of each
 *            Fugu. The Namazu half of /models is in the page payload (self.__next_f) only: read the raw HTML.
 *            sakana.ai/blog dates the launches. No OpenAPI, no changelog, no llms.txt
 * keys       SAKANAAI_API_KEY, approved for Fugu Cyber
 * list       /v1/models: id, created, owned_by. No type, context or price: these rows are the catalog. `created` is the
 *            registration, days before the launch: pubDate follows the blog. A documented id can be missing:
 *            'fugu-cyber-v1.0' and 'fugu-v1.0' 404
 * alive      POST /v1/responses with max_output_tokens 16 or more: Fugu 400s below that, Namazu takes 1. An unknown id is
 *            404 'Model "x" not found'. A key without approval lists Cyber and gets permission_error on it
 * aliases    an alias answers under its own name. A short fixed prompt counts the same input_tokens on an alias and on its
 *            pin; where two versions count alike (Ultra v1.0 and v1.1), warm a long prompt on the pin and look for
 *            cached_tokens on the alias. Max v1.0 counts one of two numbers, by the model it routes to. OpenRouter's
 *            unversioned ids do not follow Sakana's aliases: _ortSakPinned
 * probe      Fugu validates reasoning.effort (the 400 prints the enum) and tools[].type, and passes unknown fields.
 *            tool_choice is echoed and ignored: 'required', a named function and 'none' change nothing (Fugu, Max, Ultra
 *            v2.0). Namazu answers a bad effort or tool with 'backend rejected request', which names nothing; there
 *            'required' and 'none' hold, and a named function 400s, thinking or not. previous_response_id 400s on both
 * usage      Fugu reports orchestration_input_tokens and orchestration_input_cached_tokens (a part of them) in
 *            input_tokens_details, and orchestration_output_tokens in output_tokens_details: billed at the model's rates by
 *            the docs, and outside input_tokens, output_tokens and total_tokens. We do NOT count them, so Ultra shows too low
 *            a cost (kb/modules/aix/AIX-TODO-next.md). Max and Namazu run Sakana's own web tools, and count them in
 *            usage.builtin_tools.<web_search|web_fetch>.calls. Fugu and Ultra v2.0 search through the routed model, with no
 *            count; Ultra v2.0 shows no web_search_call item either
 * cost       the key is prepaid, and Ultra bills its orchestration, which max_output_tokens does not cap: about $0.30 for a
 *            small puzzle, and $2 to $3 for a hard prompt at xhigh, which runs 8 to over 15 minutes. Ablate efforts on Max
 * followers  OpenRouter (llmOrtSakLookup); names (dMessageUtils.tsx); the sakanaai row of _RSP_DIALECT_QUIRKS
 *            (openai.responsesCreate.ts)
 * </upkeep> */


// --- SakanaAI Model ID inference (auto-derived from _sakanaKnownModels) ---
export type LlmsSakanaAIModelId = typeof _sakanaKnownModels[number]['idPrefix'];


const _wireSakanaAIModelItemSchema = z.object({
  id: z.string(), // only strictly required field
  object: z.string().nullish(),
  created: z.number().nullish(),
  description: z.string().nullish(), // no longer sent; the text of an unknown id, should it return
  owned_by: z.string().nullish(),
});


// USD per 1M tokens. `tools.webSearch` is $0.007 per call of Sakana's own web tools, which only Max and Namazu run (<upkeep> usage)

const _fuguUltraPrice: ModelDescriptionSchema['chatPrice'] = {
  input: [{ upTo: 272000, price: 5 }, { upTo: null, price: 10 }],
  output: [{ upTo: 272000, price: 30 }, { upTo: null, price: 45 }],
  cache: { read: [{ upTo: 272000, price: 0.5 }, { upTo: null, price: 1 }] },
};

const _fuguMaxV2Price: ModelDescriptionSchema['chatPrice'] = {
  input: 1,
  output: 4.5,
  cache: { read: 0.1 },
  tools: { webSearch: 7 },
};

const _fuguMaxV1Price: ModelDescriptionSchema['chatPrice'] = {
  input: 2,
  output: 6,
  cache: { read: 0.25 },
  tools: { webSearch: 7 },
};

// llmVndOaiWebSearchContext with one value shows as On/Off: Sakana has no context sizes, and the adapter sends the bare
// { type: 'web_search' } (the sakanaai row of _RSP_DIALECT_QUIRKS)
const _fuguParamSpecs = [
  { paramId: 'llmVndOaiEffort' as const, enumValues: ['high', 'xhigh'] },
  { paramId: 'llmVndOaiWebSearchContext' as const, enumValues: ['high'] },
];

// LLM_IF_OAI_Responses: the 'sakanaai' dialect is served over Responses only (RESPONSES_ONLY_DIALECTS)
const _fuguUltraInterfaces = [LLM_IF_OAI_Responses, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_OAI_PromptCaching];

// the last rates Sakana published, as 'fugu-cyber-v1.0': its pricing page now refers to sales
const _fuguCyberPrice: ModelDescriptionSchema['chatPrice'] = {
  input: [{ upTo: 272000, price: 6 }, { upTo: null, price: 12 }],
  output: [{ upTo: 272000, price: 36 }, { upTo: null, price: 54 }],
  cache: { read: [{ upTo: 272000, price: 0.6 }, { upTo: null, price: 1.2 }] },
};

// thinking bills as output. Code execution, $0.12 per hour of sandbox, has no field here
const _namazuPrice: ModelDescriptionSchema['chatPrice'] = {
  input: 1.9,
  output: 6,
  cache: { read: 0.3 },
  tools: { webSearch: 7 },
};

const _namazuInterfaces = [LLM_IF_OAI_Responses, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_OAI_PromptCaching];
const _namazuParamSpecs = [
  { paramId: 'llmVndOaiEffort' as const, enumValues: ['none', 'high'] },
  { paramId: 'llmVndOaiWebSearchContext' as const, enumValues: ['high'] },
];


// Array order is the display order; matching is by longest prefix, so the order is free. A pinned id is the visible row and
// its alias a hidden symLink: when Sakana moves an alias, move the symLink (<upkeep> aliases)
const _sakanaKnownModels = llmsDefineManualMappings([
  {
    idPrefix: 'fugu-cyber',
    label: 'Sakana Fugu Cyber',
    description: 'Orchestrator specialized for cybersecurity reasoning: security analysis, vulnerability research, threat investigation. 1M context. Requires access approval from Sakana; pay-as-you-go billing only.',
    contextWindow: 1000000,
    interfaces: _fuguUltraInterfaces,
    parameterSpecs: _fuguParamSpecs,
    chatPrice: _fuguCyberPrice,
    pubDate: '20260721',
    hidden: true, // approval is per key
  },
  {
    idPrefix: 'fugu-ultra-v2.0',
    label: 'Sakana Fugu Ultra v2.0',
    description: 'Multi-agent conductor system routing a deeper pool of expert agents for complex, multi-step reasoning - maximum answer quality on hard tasks. Latest pinned version (September 2026 update, training cutoff 2026-08-28). 1M context.',
    contextWindow: 1000000,
    interfaces: _fuguUltraInterfaces,
    parameterSpecs: _fuguParamSpecs,
    chatPrice: _fuguUltraPrice,
    pubDate: '20260911',
  },
  {
    idPrefix: 'fugu-max-v2.0',
    label: 'Sakana Fugu Max v2.0',
    description: 'Cost-optimized multi-agent orchestrator, trained end-to-end to hand each piece of work to the most suitable of a pool of open, closed and customized models. Stronger, faster and cheaper than v1.0 on coding and agentic work. Latest pinned version (December 2026). Built-in web search. 1M context.',
    contextWindow: 1000000,
    interfaces: _fuguUltraInterfaces,
    parameterSpecs: _fuguParamSpecs,
    chatPrice: _fuguMaxV2Price,
    pubDate: '20261215',
  },
  {
    idPrefix: 'fugu-max-v1.0',
    label: 'Sakana Fugu Max v1.0',
    description: 'Cost-optimized multi-agent orchestrator over Sakana\'s largest model pool - open-weights and specialized models, including the NVIDIA Nemotron family. Pinned version (September 2026), superseded by v2.0 at a lower price. Built-in web search. 1M context.',
    contextWindow: 1000000,
    interfaces: _fuguUltraInterfaces,
    parameterSpecs: _fuguParamSpecs,
    chatPrice: _fuguMaxV1Price,
    pubDate: '20260911',
    hidden: true,
  },
  {
    idPrefix: 'fugu-ultra-v1.1',
    label: 'Sakana Fugu Ultra v1.1',
    description: 'Multi-agent conductor system routing 1-3 expert agents for complex, multi-step reasoning. Pinned version (July 2026 update), superseded by v2.0. 1M context.',
    contextWindow: 1000000,
    interfaces: _fuguUltraInterfaces,
    parameterSpecs: _fuguParamSpecs,
    chatPrice: _fuguUltraPrice,
    pubDate: '20260722',
    hidden: true,
  },
  {
    idPrefix: 'fugu-ultra-v1.0',
    label: 'Sakana Fugu Ultra v1.0',
    description: 'Multi-agent conductor system routing 1-3 expert agents for complex, multi-step reasoning. Pinned version, previously served as fugu-ultra-20260615. 1M context.',
    contextWindow: 1000000,
    interfaces: _fuguUltraInterfaces,
    parameterSpecs: _fuguParamSpecs,
    chatPrice: _fuguUltraPrice,
    pubDate: '20260615',
    hidden: true,
  },
  {
    idPrefix: 'fugu-ultra-20260615',
    label: 'Sakana Fugu Ultra (2026-06-15)',
    description: 'Multi-agent conductor system routing 1-3 expert agents for complex, multi-step reasoning. Legacy dated ID, superseded by fugu-ultra-v1.0 (same model). 1M context.',
    contextWindow: 1000000,
    interfaces: _fuguUltraInterfaces,
    parameterSpecs: _fuguParamSpecs,
    chatPrice: _fuguUltraPrice,
    pubDate: '20260615',
    isLegacy: true,
    hidden: true,
  },
  {
    idPrefix: 'fugu',
    label: 'Sakana Fugu',
    description: 'Fast orchestration model routing tasks across a swappable pool of frontier LLMs - low latency, high quality. 1M context. Billed at the routed underlying model\'s standard rate.',
    contextWindow: 1000000,
    interfaces: [LLM_IF_OAI_Responses, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
    parameterSpecs: _fuguParamSpecs,
    // no chatPrice until 2027-01-05 01:00 UTC: <lineup>. From then, below and from 272K input tokens: input 5 and 7, cached
    // input 0.25 and 0.35, output 25 and 35. With the price, add LLM_IF_OAI_PromptCaching and reword the description
    pubDate: '20260622',
  },
  {
    idPrefix: 'sakana-namazu-v1.0',
    label: 'Sakana Namazu v1.0',
    description: 'Japanese-specialized LLM built on Moonshot AI\'s Kimi K2.6 and adapted by Sakana on in-house Japanese and Japanese-business data, with reduced over-refusal and bias. Built-in web search and code execution. 256K context.',
    contextWindow: 262144,
    interfaces: _namazuInterfaces,
    parameterSpecs: _namazuParamSpecs,
    chatPrice: _namazuPrice,
    pubDate: '20260803',
  },
  {
    idPrefix: 'fugu-ultra',
    label: 'Sakana Fugu Ultra',
    symLink: 'fugu-ultra-v2.0',
    description: 'Multi-agent conductor system routing expert agents for complex, multi-step reasoning. Tracks the latest Fugu Ultra version. 1M context.',
  },
  {
    idPrefix: 'fugu-max',
    label: 'Sakana Fugu Max',
    symLink: 'fugu-max-v2.0',
    description: 'Cost-optimized multi-agent orchestrator over Sakana\'s largest model pool. Tracks the latest Fugu Max version. 1M context.',
  },
  {
    idPrefix: 'sakana-namazu',
    label: 'Sakana Namazu',
    symLink: 'sakana-namazu-v1.0',
    description: 'Japanese-specialized LLM with built-in web search and code execution. Tracks the latest Sakana Namazu version. 256K context.',
  },
]);


// --- OpenRouter inheritance ---

const _ORT_SAK_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  // no LLM_IF_OAI_Responses: OpenRouter serves these over Chat Completions
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
] as const);

// only the effort spec travels (Sakana's hosted web_search is a Responses-API construct; OR has its own)
const _ORT_SAK_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndOaiEffort',
] as const satisfies DModelParameterId[]);

// OpenRouter's unversioned ids stay on the version they were listed with (their canonical_slug dates it), while Sakana's
// own aliases move on: 'sakana/fugu-ultra' and 'sakana/fugu-max' count input tokens as v1.0 does, and Max bills as v1.0
const _ortSakPinned: Record<string, LlmsSakanaAIModelId> = {
  'fugu-ultra': 'fugu-ultra-v1.0',
  'fugu-max': 'fugu-max-v1.0',
  'sakana-namazu': 'sakana-namazu-v1.0',
};

/**
 * Lookup for OpenRouter: match an OR Sakana model ID to a known hardcoded model (OR's `created` is the onboarding
 * date, so pubDate must come from here).
 * @param orModelName - The model name after stripping 'sakana/' (e.g. 'fugu-ultra')
 */
export function llmOrtSakLookup(orModelName: string): OrtVendorLookupResult | undefined {

  // OR drops the '.0' minor from pins ('sakana/fugu-ultra-v2' = 'fugu-ultra-v2.0'): resolve the pinned alias, else exact,
  // then '<id>.0'. A symLink is followed only for an alias not pinned above yet, to the row that carries caps/params/pubDate
  const ref = _ortSakPinned[orModelName] ?? orModelName;
  let entry = _sakanaKnownModels.find(m => m.idPrefix === ref) ?? _sakanaKnownModels.find(m => m.idPrefix === `${ref}.0`);
  const symLink = entry && 'symLink' in entry ? entry.symLink : undefined;
  if (symLink) entry = _sakanaKnownModels.find(m => m.idPrefix === symLink);
  if (!entry?.interfaces) return undefined;

  const interfaces = entry.interfaces.filter(i => _ORT_SAK_IF_ALLOWLIST.has(i));

  const parameterSpecs = entry.parameterSpecs
    ?.filter(spec => _ORT_SAK_PARAM_ALLOWLIST.has(spec.paramId))
    .map(spec => ({ ...spec }));

  return { pubDate: entry.pubDate, interfaces, parameterSpecs };
}


function _prettyModelId(id: string): string {
  // fallback labeler for unknown models, e.g. "fugu-nano" => "Sakana Fugu Nano"
  const pretty = id
    .replaceAll(/[_-]/g, ' ')
    .split(' ')
    .map(serverCapitalizeFirstLetter)
    .join(' ')
    .trim();
  return pretty.startsWith('Fugu') ? `Sakana ${pretty}` : pretty;
}


export function sakanaAIModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {

  // tolerant top-level unwrap: accept a plain array or `{ data: [...] }`, else fall back to []
  let rawItems: unknown[] = [];
  if (Array.isArray(wireModels))
    rawItems = wireModels;
  else if (wireModels && typeof wireModels === 'object' && Array.isArray((wireModels as { data?: unknown[] }).data))
    rawItems = (wireModels as { data: unknown[] }).data;

  const descriptions: ModelDescriptionSchema[] = [];

  for (const rawItem of rawItems) {
    // per-item safeParse: one bad entry never crashes the rest
    const { data: model, error } = _wireSakanaAIModelItemSchema.safeParse(rawItem);
    if (error || !model?.id) {
      if (error) console.warn('[DEV] sakanaAI: skipping invalid model entry', z.prettifyError(error));
      continue;
    }

    // known fugu models get full caps/pricing; unknown ids are uncurated (the list API discloses no
    // type/modality/context): '[?]' + null contextWindow keeps them visible in-app but holds them
    // off the llm-registry-sync publication push
    descriptions.push(fromManualMapping(_sakanaKnownModels, model.id, model.created ?? undefined, undefined, {
      idPrefix: model.id,
      label: llmsLabelUncurated(_prettyModelId(model.id)),
      description: model.description || `New Sakana.ai arrival '${model.id}', not yet curated - capabilities and context window unverified.`,
      contextWindow: null,
      // optimistic capability leeway for 0-day arrivals; rein in when cataloged
      interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision],
      hidden: false,
    }));
  }

  // sort into editorial display order (= _sakanaKnownModels array order; unknown models sort at their
  // family slot via prefix, ties by id) - the client preserves the service's list order
  const _rank = (id: string) => {
    const exact = _sakanaKnownModels.findIndex(known => id === known.idPrefix);
    if (exact !== -1) return exact;
    const prefix = _sakanaKnownModels.findIndex(known => id.startsWith(known.idPrefix));
    return prefix === -1 ? _sakanaKnownModels.length : prefix;
  };
  return descriptions.sort((a, b) => _rank(a.id) - _rank(b.id) || a.id.localeCompare(b.id));
}
