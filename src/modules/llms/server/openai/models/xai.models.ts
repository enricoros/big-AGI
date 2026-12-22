import * as z from 'zod/v4';

import { fetchJsonOrTRPCThrow } from '~/server/trpc/trpc.router.fetchers';

import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters';

import type { ModelDescriptionSchema, OrtVendorLookupResult } from '../../llm.server.types';
import { OPENAI_API_PATHS, openAIAccess, OpenAIAccessSchema } from '../openai.access';
import type { KnownLink, KnownModel } from '../../models.mappings';
import { fromManualMapping, llmsDefineModels, llmDevCheckModels_DEV } from '../../models.mappings';


/* <lineup>
 * Flagship     4.20, 4.20 Reasoning -> 4.3
 * Premium      4.5 -> 4.6 -> 4.7                    the tier over 4.3
 * Multi-agent  4.20 Multi-Agent
 * Gone         Grok 4.1 Fast, 4 Fast, 4 0709, 3, 3 Mini: their ids answer as 4.3, at its price. Grok 2 Vision; Build 0.1, with
 *              the Code Fast ids it had absorbed: 'does not exist'
 *
 * 4.5 and up   always reason: effort 'none' 400s, 'high' is the default
 * 4.7          a larger base model than 4.6. Grok 4.7 Fast, at 2x the price, is for Grok Build only, not on the API
 * 4.6          4.5 trained further, on the same base; at high, about 1.5x the reasoning tokens of 4.5
 * 4.5          xhigh is listed and echoed, and runs as high: not offered
 * 4.3          effort 'none' turns reasoning off, 'low' is the default
 * 4.20         no effort control: the id picks reasoning or not, and any effort 400s
 * </lineup> */

/* <upkeep>
 * sources    docs.grok.com, where docs.x.ai redirects: /llms.txt indexes every page, and each reads as <path>.md.
 *            /developers/models and /developers/pricing for rates, tool fees, priority and batch; /developers/models/<dotted-id>
 *            per served model; /developers/rest-api-reference/inference/responses for request and usage fields; the release
 *            notes, dated by month. A knowledge cutoff only for 4.7, in /developers/grok-4-7. The listing wins on what is
 *            served. The docs say SpaceXSI: the ids, owned_by 'xai' and api.x.ai did not change
 * keys       XAI_API_KEY
 * list       /v1/language-models, which the app reads, is the only one with modalities and fingerprint; /v1/models is the only
 *            one with context_length, and adds the imagine models. Both have prices, aliases, long-context tiers, and the
 *            effort domain and default where a model takes one. Aliases are not shown as models
 * alive      retired ids keep answering, as grok-4.3 and at its price, so a 1-token call does not show a retirement.
 *            grok-build-0.1, which is gone, answers 'does not exist'
 * probe      unknown fields pass, in the body and in a tool, so acceptance means little; a nonsense tools[].type,
 *            service_tier, include or guidelines entry prints the valid ones. An effort outside the listing: nonsense 400s,
 *            'minimal' runs as 'low', 'max' is echoed and runs as 'high'. usage.cost_in_usd_ticks, 1e10 to the dollar, is the
 *            bill: it settles a rate or a fee. input_tokens carry a hidden prompt, about 1250 tokens on 4.5 and up, 190 below
 * followers  OpenRouter (llmOrtXaiLookup, and its ortXaiRefMap for the dated ids that OR collapses); Auto picks; the effort
 *            notes per model in xai.responsesCreate.ts; the 4.6 citation-leak filter (xai.transform-citationsLeak.ts); names
 *            (prettyShortChatModelName)
 * traps      x.ai/news 403s: the release notes are the changelog
 * </upkeep> */


// --- xAI Model ID inference (auto-derived from _knownXAIChatModels) ---
export type LlmsXAIModelId = typeof _knownXAIChatModels[number]['idPrefix'];


// configuration
const DEV_DEBUG_XAI_MODELS = (Release.TenantSlug as any) === 'staging' /* ALSO IN STAGING! */ || Release.IsNodeDevBuild;


// Pricing

// Server-side tools, on top of tokens: web search and code execution $5 / 1K calls; X search per item fetched, $5 / 1K posts
// and $10 / 1K profiles. The estimate prices web and X search calls at this rate; the reported cost is the exact one
const XAI_PRICE_TOOLS: NonNullable<ModelDescriptionSchema['chatPrice']>['tools'] = { webSearch: 5 };

// 4.3 and 4.20: one rate card
const PRICE_FLAGSHIP = {
  input: [{ upTo: 200000, price: 1.25 }, { upTo: null, price: 2.50 }],
  output: [{ upTo: 200000, price: 2.50 }, { upTo: null, price: 5.00 }],
  cache: { read: [{ upTo: 200000, price: 0.20 }, { upTo: null, price: 0.40 }] },
  tools: XAI_PRICE_TOOLS,
};

// 4.6 and 4.7: one rate card, the one of 4.5 with a higher cache read (measured)
const PRICE_PREMIUM = {
  input: [{ upTo: 200000, price: 2.00 }, { upTo: null, price: 4.00 }],
  output: [{ upTo: 200000, price: 6.00 }, { upTo: null, price: 12.00 }],
  cache: { read: [{ upTo: 200000, price: 0.50 }, { upTo: null, price: 1.00 }] },
  tools: XAI_PRICE_TOOLS,
};


// Interfaces - no LLM_IF_OAI_Responses: every xAI model goes over the xAI Responses dialect
const XAI_IF: ModelDescriptionSchema['interfaces'] = [
  LLM_IF_OAI_Chat, LLM_IF_OAI_Fn,
] as const;

const XAI_IF_Vision: ModelDescriptionSchema['interfaces'] = [
  ...XAI_IF, LLM_IF_OAI_Vision,
] as const;


// Parameters - the hosted tools, on every model
const XAI_PAR: ModelDescriptionSchema['parameterSpecs'] = [
  { paramId: 'llmVndXaiCodeExecution' },
  { paramId: 'llmVndXaiSearchInterval' },
  { paramId: 'llmVndXaiWebSearch' },
  { paramId: 'llmVndXaiXSearch' },
] as const;

// the same tools: the effort control is per model
const XAI_PAR_Reasoning = XAI_PAR;

// effort values an uncurated model may list with, in display order
const _xaiFallbackEfforts = ['none', 'low', 'medium', 'high', 'xhigh'] as const;

/** The effort control with the given values, then the hosted tools. */
const _xaiParams = (...efforts: (typeof _xaiFallbackEfforts)[number][]): ModelDescriptionSchema['parameterSpecs'] => [
  { paramId: 'llmVndOaiEffort', enumValues: efforts },
  ...XAI_PAR_Reasoning,
];


// pubDate is REQUIRED on every real model entry; symlinks inherit it.
type _XaiModelDef = (KnownModel & { pubDate: string }) | KnownLink;

const _knownXAIChatModels = llmsDefineModels<_XaiModelDef>()([

  {
    idPrefix: 'grok-4.7', // grok-latest answers as it, though no alias array lists it
    label: 'Grok 4.7',
    pubDate: '20260921',
    description: 'xAI\'s frontier model for coding, agentic tasks, and knowledge work: a larger base model than Grok 4.6 with extended reinforcement learning, better at verifying its own work and managing long context. 500K token context window, text and image inputs, always-on reasoning with effort control (low/medium/high/xhigh, default high). Knowledge cutoff: May 2026. Alias: grok-latest.',
    contextWindow: 500000,
    maxCompletionTokens: undefined,
    interfaces: [...XAI_IF_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: _xaiParams('low', 'medium', 'high', 'xhigh'),
    chatPrice: PRICE_PREMIUM,
    benchmark: { cbaElo: 1441 }, // the board's grok-4.7-xhigh
  },
  {
    idPrefix: 'grok-4.6',
    label: 'Grok 4.6',
    pubDate: '20260812',
    description: 'xAI\'s August 2026 flagship for coding, agentic tasks, and knowledge work - superseded by Grok 4.7 as xAI\'s recommended model - extending Grok 4.5 with longer supplemental training and agentic RL (co-developed with Cursor). 500K token context window, text and image inputs, always-on reasoning with effort control (low/medium/high/xhigh, default high). Knowledge cutoff: February 2026.',
    contextWindow: 500000,
    maxCompletionTokens: undefined,
    interfaces: [...XAI_IF_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: _xaiParams('low', 'medium', 'high', 'xhigh'),
    chatPrice: PRICE_PREMIUM,
    benchmark: { cbaElo: 1457 }, // the board's grok-4.6-high
  },
  {
    idPrefix: 'grok-4.5',
    label: 'Grok 4.5',
    pubDate: '20260708',
    description: 'xAI\'s July 2026 flagship with frontier performance on coding, knowledge work, and STEM - superseded by Grok 4.6 as xAI\'s recommended model. 500K token context window, text and image inputs, always-on reasoning with effort control (low/medium/high, default high). Knowledge cutoff: February 2026. Aliases: grok-4.5-latest, grok-build-latest.',
    contextWindow: 500000,
    maxCompletionTokens: undefined,
    interfaces: [...XAI_IF_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: _xaiParams('low', 'medium', 'high'),
    chatPrice: {
      input: [{ upTo: 200000, price: 2.00 }, { upTo: null, price: 4.00 }],
      output: [{ upTo: 200000, price: 6.00 }, { upTo: null, price: 12.00 }],
      cache: { read: [{ upTo: 200000, price: 0.30 }, { upTo: null, price: 0.60 }] },
      tools: XAI_PRICE_TOOLS,
    },
    benchmark: { cbaElo: 1465 },
  },
  {
    idPrefix: 'grok-4.3',
    label: 'Grok 4.3',
    pubDate: '20260417',
    description: 'xAI\'s fast, lower-priced model, with strong tool calling and a 1M token context window. Text and image inputs, reasoning with effort control (none/low/medium/high/xhigh, default low). Knowledge cutoff: December 2025.',
    contextWindow: 1000000,
    maxCompletionTokens: undefined,
    interfaces: [...XAI_IF_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: _xaiParams('none', 'low', 'medium', 'high', 'xhigh'),
    chatPrice: PRICE_FLAGSHIP,
    benchmark: { cbaElo: 1442 },
  },
  {
    idPrefix: 'grok-4.20-0309-reasoning',
    label: 'Grok 4.20 Reasoning',
    pubDate: '20260309',
    description: 'xAI\'s March 2026 flagship, reasoning variant - superseded by Grok 4.3 at the same price. 1M token context window, text and image inputs, always-on reasoning without effort control.',
    contextWindow: 1000000,
    maxCompletionTokens: undefined,
    interfaces: [...XAI_IF_Vision, LLM_IF_OAI_Reasoning],
    parameterSpecs: XAI_PAR_Reasoning,
    chatPrice: PRICE_FLAGSHIP,
    benchmark: { cbaElo: 1472 }, // the board's grok-4.20-beta-0309-reasoning
  },
  {
    idPrefix: 'grok-4.20-0309-non-reasoning',
    label: 'Grok 4.20',
    pubDate: '20260309',
    description: 'xAI\'s March 2026 flagship, non-reasoning variant: fast responses with no thinking delay. 1M token context window, text and image inputs.',
    contextWindow: 1000000,
    maxCompletionTokens: undefined,
    interfaces: XAI_IF_Vision,
    parameterSpecs: XAI_PAR,
    chatPrice: PRICE_FLAGSHIP,
    benchmark: { cbaElo: 1475 }, // the board's grok-4.20-beta1
  },
  {
    idPrefix: 'grok-4.20-multi-agent-0309',
    label: 'Grok 4.20 Multi-Agent',
    pubDate: '20260309',
    description: 'Multi-agent model that runs specialized agents in parallel for collaborative verification with reduced hallucination. Reasoning effort selects 4 vs 16 agents.',
    contextWindow: 1000000,
    maxCompletionTokens: undefined,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning], // no Fn: client tools 400 'require beta access'
    // low and medium run 4 agents, high and xhigh 16. The effort is not validated: 'none' passes too, and runs 4 agents
    parameterSpecs: _xaiParams('low', 'medium', 'high', 'xhigh'),
    chatPrice: PRICE_FLAGSHIP,
    benchmark: { cbaElo: 1471 }, // the board's grok-4.20-multi-agent-beta-0309
  },

]);


// -- xAI Model Descriptions --

function xaiValidateModelDefs_DEV(availableModels: z.infer<typeof wireXAIModelsListSchema>['models']): void {
  if (DEV_DEBUG_XAI_MODELS) {
    llmDevCheckModels_DEV('xAI', availableModels.map(m => m.id), _knownXAIChatModels.map(m => m.idPrefix));
  }
}

export async function xaiFetchModelDescriptions(access: OpenAIAccessSchema): Promise<ModelDescriptionSchema[]> {

  const { headers, url } = openAIAccess(access, null, OPENAI_API_PATHS.xaiLanguageModels);
  const modelsResponse = await fetchJsonOrTRPCThrow({ url, headers, name: 'xAI' });

  const xaiModels = wireXAIModelsListSchema.parse(modelsResponse);

  xaiValidateModelDefs_DEV(xaiModels.models);

  return xaiModels.models.reduce((acc, xm) => {

    // an uncurated model: the list gives its effort domain, so a 0-day model lists with its reasoning control; the values
    // are narrowed to what the xAI adapter accepts ('minimal'/'max' throw there)
    const unknownEfforts = _xaiFallbackEfforts.filter(e => xm.capabilities?.reasoning_effort?.includes(e));
    const unknownModelFallback: KnownModel = {
      idPrefix: xm.id,
      // no '[?]' marker: the language-models list characterizes it, modalities included - see llmsLabelUncurated
      label: _xaiFormatNewModelLabel(xm.id),
      description: `New xAI arrival '${xm.id}', not yet curated - context window unverified.`,
      contextWindow: null, // not in this list; null, never a guess
      interfaces: [
        ...XAI_IF,
        ...(xm.input_modalities?.includes('image') ? [LLM_IF_OAI_Vision] : []),
        ...(unknownEfforts.length ? [LLM_IF_OAI_Reasoning] : []),
      ],
      parameterSpecs: unknownEfforts.length < 2 ? XAI_PAR : _xaiParams(...unknownEfforts),
      ...(xm.prompt_text_token_price != null && xm.completion_text_token_price != null && {
        chatPrice: {
          input: xm.prompt_text_token_price / 10000,
          output: xm.completion_text_token_price / 10000,
        },
      }),
    };

    const modelDescription = fromManualMapping(_knownXAIChatModels, xm.id, xm.created, undefined, unknownModelFallback);

    // quick validation for non-text modalities
    const knownInputModalities = ['text', 'image'];
    const knownOutputModalities = ['text'];
    const nonTextInput = xm.input_modalities?.filter(m => !knownInputModalities.includes(m)) || [];
    const nonTextOutput = xm.output_modalities?.filter(m => !knownOutputModalities.includes(m)) || [];
    if (nonTextInput.length > 0 || nonTextOutput.length > 0) {
      console.warn(`[xAI Model Check] Model '${xm.id}' has non-text modalities. Input: [${nonTextInput.join(', ')}], Output: [${nonTextOutput.join(', ')}]`);
      modelDescription.label += ' 🧩';
      let modalityDetails = '';
      if (nonTextInput.length > 0) modalityDetails += ` Input: ${nonTextInput.join(', ')}.`;
      if (nonTextOutput.length > 0) modalityDetails += ` Output: ${nonTextOutput.join(', ')}.`;
      modelDescription.description += ` Supports additional modalities.${modalityDetails}`;
    }

    acc.push(modelDescription);
    return acc;
  }, [] as ModelDescriptionSchema[]);
}

// sort order, by exact id, then by prefix
const _xaiIdStartsWithOrder = [
  'grok-4.7',
  'grok-4.6',
  'grok-4.5',
  'grok-4.3',
  'grok-4.20-0309-reasoning',
  'grok-4.20-0309-non-reasoning',
  'grok-4.20-multi-agent-0309',
];

export function xaiModelSort(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  const aExact = _xaiIdStartsWithOrder.indexOf(a.id);
  const bExact = _xaiIdStartsWithOrder.indexOf(b.id);

  if (aExact !== -1 && bExact !== -1)
    return aExact - bExact;

  if (aExact !== -1) return -1;
  if (bExact !== -1) return 1;

  const aStartsWith = _xaiIdStartsWithOrder.findIndex((prefix) => a.id.startsWith(prefix));
  const bStartsWith = _xaiIdStartsWithOrder.findIndex((prefix) => b.id.startsWith(prefix));

  if (aStartsWith !== bStartsWith)
    return aStartsWith - bStartsWith;

  return b.label.localeCompare(a.label);
}

function _xaiFormatNewModelLabel(modelId: string): string {
  if (!modelId) return 'Unknown Model';

  const parts = modelId.split('-');
  if (parts.length)
    parts[0] = parts[0].charAt(0).toUpperCase() + parts[0].slice(1);

  let hasBeta = false;
  const cleanedParts = parts.filter(part => {
    if (part.toLowerCase() === 'beta') {
      hasBeta = true;
      return false;
    }
    return true;
  });

  return '[new] ' + cleanedParts.join(' ') + (hasBeta ? ' (beta)' : '');
}


// --- OpenRouter inheritance ---

const _ORT_XAI_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
] as const);

// only the effort spec travels: xAI's server-side tools are native-only, OR does not tunnel them
const _ORT_XAI_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndOaiEffort',
] as const satisfies DModelParameterId[]);

/**
 * Lookup for OpenRouter: match an OR xAI model ID to a known hardcoded xAI model.
 * OR's `reasoning.supported_efforts` omits 'xhigh' for grok-4.3, which takes it through OR - so our swept
 * definitions own the effort list, and OR's `reasoning.mandatory` is used only to subtract 'none'.
 * @param orModelName - The model name after stripping 'x-ai/' (e.g. 'grok-4.5')
 */
export function llmOrtXaiLookup(orModelName: string): OrtVendorLookupResult | undefined {

  // OR collapses the dated native ids. Unmapped: 'grok-4.20' (native splits reasoning/non-reasoning, OR's single id is
  // a binary toggle - verified).
  const ortXaiRefMap: Record<string, string> = {
    'grok-4.20-multi-agent': 'grok-4.20-multi-agent-0309',
  };
  const entry = _knownXAIChatModels.find(m => m.idPrefix === (ortXaiRefMap[orModelName] ?? orModelName));
  if (!entry?.interfaces) return undefined;

  const interfaces = entry.interfaces.filter(i => _ORT_XAI_IF_ALLOWLIST.has(i));

  const parameterSpecs = entry.parameterSpecs
    ?.filter(spec => _ORT_XAI_PARAM_ALLOWLIST.has(spec.paramId))
    .map(spec => ({ ...spec }));

  return { pubDate: entry.pubDate, interfaces, parameterSpecs };
}


export const wireXAIModelSchema = z.object({
  id: z.string(),
  object: z.literal('model'),
  owned_by: z.literal('xai').or(z.string()),

  // timestamps
  created: z.number().optional(),
  updated: z.number().optional(),
  version: z.string().optional(),

  // modalities
  input_modalities: z.array(z.string()),    // 'text', 'image', etc.
  output_modalities: z.array(z.string()),   // 'text', 'image', etc.

  // pricing (raw units: divide by 10,000 for $/M tokens)
  prompt_text_token_price: z.number().optional(),
  prompt_image_token_price: z.number().optional(),
  completion_text_token_price: z.number().optional(),
  cached_prompt_text_token_price: z.number().optional(),
  search_price: z.number().optional(),
  // long-context pricing (above long_context_threshold tokens)
  prompt_text_token_price_long_context: z.number().optional(),
  cached_prompt_text_token_price_long_context: z.number().optional(),
  completion_text_token_price_long_context: z.number().optional(),
  long_context_threshold: z.number().optional(),
  // image generation pricing (non-chat models)
  image_price: z.number().optional(),

  fingerprint: z.string().optional(),
  aliases: z.array(z.string()).optional(),

  // Reasoning effort domain - present only on effort-configurable models (absent on 4.20)
  capabilities: z.object({
    reasoning_effort: z.array(z.string()).optional(),
    default_reasoning_effort: z.string().optional(),
  }).optional(),
});

export const wireXAIModelsListSchema = z.object({
  models: z.array(wireXAIModelSchema),
});
