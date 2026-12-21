import type { GeminiWire_API_Models_List } from '~/modules/aix/server/dispatch/wiretypes/gemini.wiretypes';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters';
import { LLM_IF_GEM_CodeExecution, LLM_IF_GEM_Interactions, LLM_IF_HOTFIX_NoStream, LLM_IF_NoTemperature, LLM_IF_HOTFIX_StripImages, LLM_IF_HOTFIX_StripSys0, LLM_IF_HOTFIX_Sys0ToUsr0, LLM_IF_Inputs_Video, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_Outputs_Audio, LLM_IF_Outputs_Image, LLM_IF_Outputs_NoText } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema, OrtVendorLookupResult } from '../llm.server.types';
import { createVariantInjector, ModelVariantMap } from '../llm.server.variants';
import { llmsDefineModels, formatPubDate, llmDevCheckModels_DEV } from '../models.mappings';


/* <lineup>
 * Top          4 Argon -> 4 Carbon
 * Pro          2.5 Pro -> 3.1 Pro Preview -> 4 Neon
 * Flash        2.5 -> 3 Preview -> 3.5 -> 3.6 -> 3.7 -> 3.8 -> 4 Hydrogen -> 4 Helium
 * Flash-Lite   2.5 -> 3.1 -> 3.5
 * Open         Gemma 4 31B, 26B MoE                      free tier only
 * Image        Nano Banana (2.5 Flash Image) -> 2 (3.1 Flash Image) -> 2.1 -> 3
 * Image Pro    Nano Banana Pro (3 Pro Image)
 * Image Lite   Nano Banana 2 Lite (3.1 Flash-Lite Image)
 * Video        Omni Flash Preview -> 1.1 -> 1.2          Interactions API
 * Speech       2.5 Flash and Pro TTS, 3.1 Flash TTS -> 3.8 Flash TTS, 3.8 Flash-Lite TTS
 * Agents       Antigravity 05-2026 -> 09-2026; Deep Research, Deep Research Max (04-2026)     Interactions API
 * Robotics     Robotics-ER 2 Preview
 * Not chat     Transcribe (src/modules/asrx), Live, Live Translate, Lyria, Genie, Decision, Embedding
 * Gone         1.x, 2.0, LearnLM, Imagen, Veo; Gemma 3, which OpenRouter still serves
 *
 * Gemini 4     one context window for input, thinking and output; implicit caching only
 * 4 Neon, 4 Hydrogen, 4 Helium   the only ones with 'xhigh', which spends 2-6x the thinking of 'high'
 * 4 Helium     the first of Gemini 4 with 'minimal'. Google's name for it has no generation: gemini-helium, our hidden link
 * 3.6 and up   ignore temperature, top_p and top_k, as does 3.5 Flash-Lite, and refuse a conversation that ends with a model turn.
 *              The others honor temperature, 3.5 Flash too where OpenRouter serves it. Google's list: docs/whats-new-gemini-3.6
 * 2.5          thinks by budget, all later ones by level
 * Routed       Argon to Carbon; 3.7 Flash and 2.5 Pro to 3.8 Flash; 3.5 Flash to 3.6 Flash; 2.5 Flash to 3.5 Flash-Lite;
 *              3.1 Flash-Lite Preview to 3.1 Flash-Lite; Omni 1.1 to 1.2. Billed as the model that answers
 * </lineup> */

/* <upkeep>
 * sources    aistudio.google.com/docs/{models,pricing,changelog,deprecations,thinking}.md, raw. Deprecations is the authority on
 *            shutdown dates: 'No shutdown date announced' means no `deprecated` field
 * schema     generativelanguage.googleapis.com/$discovery/rest?version=v1beta
 * keys       GEMINI_API_KEY (paid), GEMINI_API_KEY_FREE: no Carbon, Neon, 3.1 Pro or Nano Banana (429), and 404 on what is closed
 *            to new users
 * list       /v1beta/models?pageSize=1000, else the newest are cut at 50. It has no dates, and 'generateContent' there does not
 *            mean that it answers: the Interactions-only models have it too. It has ids that the docs do not: gemini-4-helium
 * alive      1 token; `modelVersion` in the answer names the model a retired id is routed to. Agents and Omni: POST /interactions
 *            without input, 'Missing input' or 'Missing required field' when alive, 404 when shut down. Image models take 1 token too
 *            (no image is made), except Nano Banana 3, which refuses maxOutputTokens
 * probe      unknown fields, levels and enum values 400, with three exceptions: level 'max' passes and is the default level,
 *            temperature passes where it is ignored, and thinkingBudget passes on most level models without being a budget.
 *            Refused pairs: level with budget; Google Search with functions, unless includeServerSideToolInvocations is set
 * remove     an id that Google shut down goes in filterNotFoundModelNames, as the list brings dead ids back. Its row stays while
 *            OpenRouter serves it
 * followers  OpenRouter (llmOrtGemLookup, t2i/vendors/openrouter); Auto picks; Draw (t2i/vendors/gemini); Speak (speex.config.ts);
 *            Transcribe (asrx.config.ts); the model lists in gemini.generateContent.ts; names (_prettyGeminiModelName)
 * traps      in zsh write ${m}:generateContent: a bare $m:g is a history modifier, and every probe 404s
 * </upkeep> */


// dev options
const DEV_DEBUG_GEMINI_MODELS = (Release.TenantSlug as any) === 'staging' /* ALSO IN STAGING! */ || Release.IsNodeDevBuild;


// supported interfaces
const geminiChatInterfaces: NonNullable<GeminiWire_API_Models_List.Model['supportedGenerationMethods']> = ['generateContent'];

// listed with generateContent, and not chat models: matched on the display name
const filterUnallowedNames = [
  'Legacy',
  'Lyria', // music
  'Transcribe', // speech to text, for ASRx (asrx transcribe-gemini.ts)
];

const filterLyingModelNames: GeminiWire_API_Models_List.Model['name'][] = [
  // symlinks that are too vague: the user picks the model
  'models/gemini-pro-latest',
  'models/gemini-flash-latest',
  'models/gemini-flash-latest-high-res-exp',
  'models/gemini-flash-lite-latest',
  'models/antigravity-preview-latest', // Interactions-only: without a definition it would show as a chat model, and 400
];

// 404 on use: kept so that they stay hidden if the list returns them again, as stale replicas have done
const filterNotFoundModelNames: GeminiWire_API_Models_List.Model['name'][] = [
  'models/gemini-robotics-er-1.5-preview',
  'models/gemini-robotics-er-1.6-preview',
  'models/gemini-2.0-flash-lite-001',
  'models/gemini-2.0-flash-lite',
  'models/gemini-2.0-flash',
  'models/gemini-2.0-flash-001',
  'models/gemini-3-pro-preview',
  'models/deep-research-pro-preview-12-2025',
];


// Pricing: https://aistudio.google.com/docs/pricing

// 2027-01-01: the introductory prices end - set geminiFlashPricing, gemini38FlashTTSPricing, gemini38FlashLiteTTSPricing and
// geminiRoboticsER2Pricing to the list prices in their comments
// 2027-01-12: cache writes on every Gemini 4 model bill at 1.25x input - add `cache.write` to the three Gemini 4 consts: Carbon 5.00,
// Neon 3.75, Hydrogen and Helium 1.875. The usage has no count of written tokens yet: without one our costs will be low. A request opts out
// with `cacheControl: { mode: 'OFF' }`, accepted ahead of the date

const geminiExpFree: ModelDescriptionSchema['chatPrice'] = {
  input: 'free', output: 'free',
};

// Google Search grounding: $14 / 1K queries after 5,000 free per month, shared across the Gemini 3+ models
const GEM_PRICE_TOOLS: NonNullable<ModelDescriptionSchema['chatPrice']>['tools'] = { webSearch: 14 };

const gemini4CarbonPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 4.00,
  output: 20.00,
  cache: { read: 0.20 },
  tools: GEM_PRICE_TOOLS,
};

const gemini4NeonPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 3.00,
  output: 15.00,
  cache: { read: 0.15 },
  tools: GEM_PRICE_TOOLS,
};

// Hydrogen and Helium: one rate card
const gemini4HydrogenPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.50,
  output: 7.50,
  cache: { read: 0.075 },
  tools: GEM_PRICE_TOOLS,
};

// 3.8 and 3.6 Flash: one rate card
const geminiFlashPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.75, // $1.50 from 2027-01-01
  output: 3.75, // $7.50 from 2027-01-01
  cache: { read: 0.075 }, // $0.15 from 2027-01-01
  tools: GEM_PRICE_TOOLS,
};

const gemini35FlashLitePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.30,
  output: 2.50,
  cache: { read: 0.03 },
  tools: GEM_PRICE_TOOLS,
};

// Omni: this shape has one output rate, and ~98% of the output tokens are video - so it is the video rate (5,792 tokens per second of
// 720p). Text and thinking output is $9.00
const geminiOmniPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.50,
  output: 17.50, // ~$0.10/s of 720p
};

const geminiOmni12Pricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.50,
  output: 12.00, // ~$0.07/s of 720p
};

const gemini31FlashLitePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.25, // audio is $0.50, not differentiated
  output: 1.50,
  cache: { read: 0.025 }, // audio is $0.05
  tools: GEM_PRICE_TOOLS,
};

// Image models: `output` is the text and thinking rate. FUTURE (kb/modules/LLM-pricing-direction.md, disjoint output classes): images have
// their own rate, in the comments, and this shape has one output rate - so a generated image is costed at the text rate, 4x to 20x under

// Nano Banana 3 and 2.1: one rate card
const geminiNanoBananaPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.50,
  output: 7.50, // images $30.00: 1K $0.0336 [1120 tok], 2K $0.0504 [1680 tok], 4K $0.113 [3780 tok], 8K $0.3402 [11340 tok] (8K: Nano Banana 3 only, by upscale)
  tools: GEM_PRICE_TOOLS,
};

const gemini31FlashImagePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50,
  output: 3.00, // images $60.00: 0.5K $0.045, 1K $0.067, 2K $0.101, 4K $0.151
  tools: GEM_PRICE_TOOLS,
};

const gemini31FlashLiteImagePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.25,
  output: 1.50, // images $30.00: 1K $0.0336
};

const gemini30ProPricing: ModelDescriptionSchema['chatPrice'] = {
  input: [{ upTo: 200000, price: 2.00 }, { upTo: null, price: 4.00 }],
  output: [{ upTo: 200000, price: 12.00 }, { upTo: null, price: 18.00 }],
  cache: { read: [{ upTo: 200000, price: 0.20 }, { upTo: null, price: 0.40 }] },
  tools: GEM_PRICE_TOOLS,
};

const gemini30ProImagePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 2.00, // no >200k tier, unlike 3.1 Pro
  output: 12.00, // images $120.00: 1K and 2K $0.134, 4K $0.24
  tools: GEM_PRICE_TOOLS,
};

const gemini30FlashPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // audio is $1.00, not differentiated
  output: 3.00,
  cache: { read: 0.05 }, // audio is $0.10
  tools: GEM_PRICE_TOOLS,
};

const gemini25ProPricing: ModelDescriptionSchema['chatPrice'] = {
  input: [{ upTo: 200000, price: 1.25 }, { upTo: null, price: 2.50 }],
  output: [{ upTo: 200000, price: 10.00 }, { upTo: null, price: 15.00 }],
  cache: { read: [{ upTo: 200000, price: 0.125 }, { upTo: null, price: 0.25 }] },
};

const gemini25FlashLitePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.10, // audio is $0.30, not differentiated
  output: 0.40,
  cache: { read: 0.01 }, // audio is $0.03
};

// Speech models: output is audio, 25 tokens per second

const gemini25FlashPreviewTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // output is $10.00
};

const gemini25ProPreviewTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.00, // output is $20.00
};

const gemini31FlashTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.00,
  output: 20.00,
};

const gemini38FlashTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // $1.00 from 2027-01-01
  output: 9.00, // $18.00 from 2027-01-01
};

const gemini38FlashLiteTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // $1.00 from 2027-01-01
  output: 6.00, // $12.00 from 2027-01-01
};

const geminiRoboticsER2Pricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.00, // $2.00 from 2027-01-01
  output: 5.00, // $10.00 from 2027-01-01
  cache: { read: 0.10 }, // $0.20 from 2027-01-01
  tools: GEM_PRICE_TOOLS,
};


// Interfaces - LLM_IF_Outputs_Image is implied by the image parameters (llmsAutoImplyInterfaces)
const IF_25 = [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_GEM_CodeExecution, LLM_IF_OAI_PromptCaching, LLM_IF_Inputs_Video];
const IF_30 = [...IF_25];
const IF_35 = [...IF_30, LLM_IF_NoTemperature]; // the API accepts sampling controls and ignores them: as varied at 0 as at 2
const IF_GEMMA = [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_GEM_CodeExecution];
const IF_OMNI = [LLM_IF_HOTFIX_Sys0ToUsr0, LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_GEM_Interactions];
const IF_AGENT = [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_GEM_Interactions];
const IF_TTS = [
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision,
  LLM_IF_Outputs_Audio, LLM_IF_Outputs_NoText,
  LLM_IF_HOTFIX_StripSys0, // system instructions 400
  LLM_IF_HOTFIX_NoStream, // 3.8 can stream (audio/l16 chunks, instead of audio/wav), not used
];


// Image models: the ratios every Gemini image model takes - Nano Banana Pro and Nano Banana (2.5) 400 on the 1:4/4:1/1:8/8:1
// that only the Nano Banana 2 family accepts (natively and through OpenRouter)
export const GEM_IMAGE_AR_NO_EXTREMES: string[] = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];


// Parameters
type _GemEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
type _ParameterSpecs = NonNullable<ModelDescriptionSchema['parameterSpecs']>;

/**
 * Gemini 3+ chat models: thinking by level, and the hosted tools.
 * - the levels of each model are in its row, as any other 400s. Pro, Carbon, Neon and Hydrogen cannot turn thinking off; 'minimal' gives
 *   no thoughts, and so does 'low' at times on Carbon and 3.8 Flash
 * - default level: 'medium' on Carbon and 3.6/3.8 Flash, 'minimal' on the Flash-Lites, 'high' on the others
 * - never 'max' (the API takes it, as the default level) nor llmVndGeminiThinkingBudget (taken, and not honored as a budget)
 */
const _chatParams = (...efforts: _GemEffort[]): _ParameterSpecs => [
  { paramId: 'llmVndGemEffort', enumValues: efforts },
  { paramId: 'llmVndGeminiMediaResolution' },
  { paramId: 'llmVndGeminiCodeExecution' },
  { paramId: 'llmVndGeminiGoogleSearch' },
  { paramId: 'llmVndGeminiUrlContext' },
];

/** Gemini 2.5 chat models: thinking by budget, where none is auto, and 0 turns it off except on 2.5 Pro; levels 400. */
const _chatParams25 = (budgetRange?: [number, number]): _ParameterSpecs => [
  { paramId: 'llmVndGeminiThinkingBudget', ...(budgetRange && { rangeOverride: budgetRange }) },
  { paramId: 'llmVndGeminiGoogleSearch' },
  { paramId: 'llmVndGeminiUrlContext' },
];

const _gemmaParams: _ParameterSpecs = [ // URL Context and the other levels 400
  { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'high'] },
  { paramId: 'llmVndGeminiCodeExecution' },
  { paramId: 'llmVndGeminiGoogleSearch' },
];

/** Image models with Search grounding and a choice of size; `aspectRatios` where the model does not take all 14. */
const _imageParams = (efforts: _GemEffort[], aspectRatios?: string[]): _ParameterSpecs => [
  { paramId: 'llmVndGemEffort', enumValues: efforts },
  { paramId: 'llmVndGeminiGoogleSearch' },
  { paramId: 'llmVndGeminiAspectRatio', ...(aspectRatios && { enumValues: aspectRatios }) },
  { paramId: 'llmVndGeminiImageSize' },
];


// --- Gemini Model ID inference (auto-derived from _knownGeminiModels) ---
export type LlmsGeminiModelId = typeof _knownGeminiModels[number]['id'];

type _GeminiModelDef = {
  id: string,
  labelOverride?: string,
  symLink?: string,
  deprecated?: string, // the shutdown date, or the date from which requests are routed
} & Pick<ModelDescriptionSchema, 'pubDate' | 'interfaces' | 'parameterSpecs' | 'chatPrice' | 'hidden' | 'benchmark'>
  & Partial<Pick<ModelDescriptionSchema, 'contextWindow' | 'maxCompletionTokens'>> // where the list is wrong: it reports the one window of Gemini 4 as two limits
  & { pubDate: string };

// A superseded model stays, hidden, for the users who selected it and for OpenRouter. `benchmark` is LMArena text, style control on, at the
// highest level on the board
const _knownGeminiModels = llmsDefineModels<_GeminiModelDef>()([

  /// Generation 4

  {
    id: 'models/gemini-4-carbon',
    labelOverride: 'Gemini 4 Carbon',
    pubDate: '20261110',
    chatPrice: gemini4CarbonPricing,
    contextWindow: 1_048_576,
    maxCompletionTokens: 65_536, // when streaming; the list's 32K is the limit without
    interfaces: IF_35,
    parameterSpecs: _chatParams('low', 'medium', 'high'),
    benchmark: { cbaElo: 1528 },
  },
  {
    hidden: true, // routed to 4 Carbon
    id: 'models/gemini-4-argon',
    labelOverride: 'Gemini 4 Argon',
    pubDate: '20260930', // by invitation, the API opened on 2026-10-13
    deprecated: '2026-12-15',
    chatPrice: gemini4CarbonPricing,
    contextWindow: 1_048_576,
    maxCompletionTokens: 65_536,
    interfaces: IF_35,
    parameterSpecs: _chatParams('low', 'medium', 'high'),
    benchmark: { cbaElo: 1525 },
  },
  {
    id: 'models/gemini-4-neon',
    labelOverride: 'Gemini 4 Neon',
    pubDate: '20261118',
    chatPrice: gemini4NeonPricing,
    contextWindow: 1_048_576,
    interfaces: IF_35,
    parameterSpecs: _chatParams('low', 'medium', 'high', 'xhigh'),
    benchmark: { cbaElo: 1511 },
  },
  {
    id: 'models/gemini-4-helium', // shown as the versioned id; the docs name only gemini-helium, and both answer as it
    labelOverride: 'Gemini 4 Helium',
    pubDate: '20261218',
    chatPrice: gemini4HydrogenPricing,
    contextWindow: 1_048_576,
    interfaces: IF_35,
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high', 'xhigh'),
    benchmark: { cbaElo: 1495 + 2 }, // no row on the board: above 4 Hydrogen, which it succeeds
  },
  {
    id: 'models/gemini-helium',
    labelOverride: 'Gemini Helium',
    pubDate: '20261218',
    symLink: 'models/gemini-4-helium', // the rest is copied from it
    chatPrice: gemini4HydrogenPricing,
    contextWindow: 1_048_576,
    interfaces: IF_35,
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high', 'xhigh'),
  },
  {
    hidden: true, // superseded by Helium, at the same price
    id: 'models/gemini-4-hydrogen',
    labelOverride: 'Gemini 4 Hydrogen',
    pubDate: '20261112',
    chatPrice: gemini4HydrogenPricing,
    contextWindow: 1_048_576,
    interfaces: IF_35,
    parameterSpecs: _chatParams('low', 'medium', 'high', 'xhigh'),
    benchmark: { cbaElo: 1495 },
  },


  /// Generation 3.5 to 3.8

  {
    id: 'models/gemini-3.8-flash',
    labelOverride: 'Gemini 3.8 Flash',
    pubDate: '20260902',
    chatPrice: geminiFlashPricing,
    interfaces: IF_35,
    parameterSpecs: _chatParams('low', 'medium', 'high'),
    benchmark: { cbaElo: 1496 },
  },
  {
    hidden: true, // routed to 3.8 Flash
    id: 'models/gemini-3.7-flash',
    labelOverride: 'Gemini 3.7 Flash',
    pubDate: '20260813',
    chatPrice: geminiFlashPricing,
    interfaces: IF_35,
    parameterSpecs: _chatParams('low', 'medium', 'high'),
    benchmark: { cbaElo: 1488 },
  },
  {
    id: 'models/gemini-3.6-flash',
    labelOverride: 'Gemini 3.6 Flash',
    pubDate: '20260721',
    chatPrice: geminiFlashPricing,
    interfaces: IF_35,
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high'),
    benchmark: { cbaElo: 1482 },
  },
  {
    hidden: true, // routed to 3.6 Flash
    id: 'models/gemini-3.5-flash',
    labelOverride: 'Gemini 3.5 Flash',
    pubDate: '20260519',
    chatPrice: geminiFlashPricing,
    interfaces: IF_30, // the routed id ignores temperature; OpenRouter serves the original, which honors it
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high'),
    benchmark: { cbaElo: 1477 },
  },
  {
    id: 'models/gemini-3.5-flash-lite',
    labelOverride: 'Gemini 3.5 Flash-Lite',
    pubDate: '20260721',
    chatPrice: gemini35FlashLitePricing,
    interfaces: IF_35,
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high'),
    benchmark: { cbaElo: 1455 },
  },


  /// Generation 3.1

  {
    id: 'models/gemini-3.1-pro-preview',
    labelOverride: 'Gemini 3.1 Pro Preview',
    pubDate: '20260219',
    chatPrice: gemini30ProPricing,
    interfaces: IF_30,
    parameterSpecs: _chatParams('low', 'medium', 'high'),
    benchmark: { cbaElo: 1487 },
  },
  {
    hidden: true, // variant that prefers the caller's tools over bash
    id: 'models/gemini-3.1-pro-preview-customtools',
    labelOverride: 'Gemini 3.1 Pro Preview (Custom Tools)',
    pubDate: '20260219',
    chatPrice: gemini30ProPricing,
    interfaces: IF_30,
    parameterSpecs: _chatParams('low', 'medium', 'high'),
    benchmark: { cbaElo: 1487 - 1 }, // -1: below gemini-3.1-pro-preview
  },

  // Function calling works on Nano Banana 3, although its model page says no. It 400s on URL context, JSON mode and maxOutputTokens
  // Size 8K and '<width>x<height>' are not offered: an 8K answer is 33-49 MB, over what the Edge server route holds (128 MB)
  {
    id: 'models/gemini-nano-banana-3',
    labelOverride: 'Nano Banana 3',
    pubDate: '20261208',
    chatPrice: geminiNanoBananaPricing,
    interfaces: IF_30,
    parameterSpecs: _imageParams(['minimal', 'medium', 'high']),
  },
  {
    id: 'models/gemini-nano-banana-2.1',
    labelOverride: 'Nano Banana 2.1',
    pubDate: '20261006',
    chatPrice: geminiNanoBananaPricing,
    interfaces: IF_30,
    parameterSpecs: _imageParams(['minimal', 'medium', 'high']),
  },
  {
    hidden: true, // superseded by Nano Banana 2.1
    id: 'models/gemini-3.1-flash-image',
    labelOverride: 'Nano Banana 2',
    pubDate: '20260528',
    chatPrice: gemini31FlashImagePricing,
    interfaces: IF_30,
    parameterSpecs: _imageParams(['minimal', 'high']), // also takes size '512', not offered: no other model does
  },
  {
    hidden: true, // superseded by gemini-3.1-flash-image; past its shutdown date, and still its own version
    id: 'models/gemini-3.1-flash-image-preview',
    labelOverride: 'Nano Banana 2 Preview',
    pubDate: '20260226',
    deprecated: '2026-06-25',
    chatPrice: gemini31FlashImagePricing,
    interfaces: IF_30,
    parameterSpecs: _imageParams(['minimal', 'high']),
  },
  {
    id: 'models/gemini-3.1-flash-lite-image',
    labelOverride: 'Nano Banana 2 Lite',
    pubDate: '20260630',
    chatPrice: gemini31FlashLiteImagePricing,
    interfaces: IF_30,
    parameterSpecs: [ // 1K only, and Search 400s
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'high'] },
      { paramId: 'llmVndGeminiAspectRatio' },
    ],
  },
  {
    id: 'models/gemini-3.1-flash-lite',
    labelOverride: 'Gemini 3.1 Flash-Lite',
    pubDate: '20260507',
    deprecated: '2027-05-07',
    chatPrice: gemini31FlashLitePricing,
    interfaces: IF_30,
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high'),
    benchmark: { cbaElo: 1433 },
  },
  {
    hidden: true, // routed to 3.1 Flash-Lite
    id: 'models/gemini-3.1-flash-lite-preview',
    labelOverride: 'Gemini 3.1 Flash-Lite Preview',
    pubDate: '20260303',
    deprecated: '2026-05-25',
    chatPrice: gemini31FlashLitePricing,
    interfaces: IF_30,
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high'),
    benchmark: { cbaElo: 1433 },
  },


  /// Generation 3.0

  {
    id: 'models/gemini-3-pro-image',
    labelOverride: 'Nano Banana Pro',
    pubDate: '20260528',
    chatPrice: gemini30ProImagePricing,
    interfaces: IF_30,
    parameterSpecs: _imageParams(['minimal', 'low', 'medium', 'high'], GEM_IMAGE_AR_NO_EXTREMES),
  },
  {
    hidden: true, // superseded by gemini-3-pro-image; past its shutdown date, and still its own version
    id: 'models/gemini-3-pro-image-preview',
    labelOverride: 'Nano Banana Pro Preview',
    pubDate: '20251120',
    deprecated: '2026-06-25',
    chatPrice: gemini30ProImagePricing,
    interfaces: IF_30,
    parameterSpecs: _imageParams(['minimal', 'low', 'medium', 'high'], GEM_IMAGE_AR_NO_EXTREMES),
  },
  {
    id: 'models/nano-banana-pro-preview',
    labelOverride: 'Nano Banana Pro',
    pubDate: '20251120',
    symLink: 'models/gemini-3-pro-image', // the rest is copied from it
    chatPrice: gemini30ProImagePricing,
    interfaces: IF_30,
    parameterSpecs: _imageParams(['minimal', 'low', 'medium', 'high'], GEM_IMAGE_AR_NO_EXTREMES),
  },
  {
    hidden: true, // superseded by the later Flash models
    id: 'models/gemini-3-flash-preview',
    labelOverride: 'Gemini 3 Flash Preview',
    pubDate: '20251217',
    chatPrice: gemini30FlashPricing,
    interfaces: IF_30,
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high'),
    benchmark: { cbaElo: 1473 },
  },


  /// Generation 2.5 - closed to new users (404)

  {
    hidden: true, // routed to 3.8 Flash
    id: 'models/gemini-2.5-pro',
    labelOverride: 'Gemini 2.5 Pro',
    pubDate: '20250617',
    deprecated: '2026-12-01',
    chatPrice: geminiFlashPricing,
    interfaces: IF_35, // of 3.8 Flash
    parameterSpecs: _chatParams25([128, 32768]), // of 2.5 Pro: the route maps any budget
    benchmark: { cbaElo: 1446 },
  },
  // takes a single turn
  {
    hidden: true, // superseded by 3.8 Flash TTS
    id: 'models/gemini-2.5-pro-preview-tts',
    pubDate: '20250520',
    deprecated: '2027-01-30',
    chatPrice: gemini25ProPreviewTTSPricing,
    interfaces: IF_TTS,
  },


  /// Interactions API: video models and agents - see kb/modules/LLM-gemini-interactions.md

  // Omni: text or an image in (audio 400s), clips up to 15s with audio out. The adapter matches 'omni' in the id
  {
    id: 'models/gemini-omni-1.2-flash',
    labelOverride: 'Gemini Omni 1.2 Flash (video)',
    pubDate: '20261105',
    chatPrice: geminiOmni12Pricing,
    interfaces: IF_OMNI,
  },
  {
    hidden: true, // routed to Omni 1.2 Flash
    id: 'models/gemini-omni-1.1-flash',
    labelOverride: 'Gemini Omni 1.1 Flash (video)',
    pubDate: '20260827',
    deprecated: '2026-12-10',
    chatPrice: geminiOmni12Pricing,
    interfaces: IF_OMNI,
  },
  {
    hidden: true, // superseded by Omni 1.2 Flash; past its shutdown date, and still answers
    id: 'models/gemini-omni-flash-preview',
    labelOverride: 'Gemini Omni Flash Preview (video)',
    pubDate: '20260630',
    deprecated: '2026-10-22',
    chatPrice: geminiOmniPricing,
    interfaces: IF_OMNI,
  },

  // Antigravity: a general agent in a Linux sandbox hosted by Google, which is not billed during the preview. The price is the default
  // model's; another can be set in agent_config.model, which we do not send
  {
    id: 'models/antigravity-preview-09-2026',
    labelOverride: 'Antigravity Agent Preview (2026-09)',
    pubDate: '20260914', // first listed, announced on 2026-09-17
    chatPrice: gemini4HydrogenPricing,
    interfaces: IF_AGENT,
  },
  {
    hidden: true, // superseded by 09-2026; past its shutdown date, and still answers
    id: 'models/antigravity-preview-05-2026',
    labelOverride: 'Antigravity Agent Preview (2026-05)',
    pubDate: '20260519',
    deprecated: '2026-10-05',
    chatPrice: geminiFlashPricing,
    interfaces: IF_AGENT,
  },

  // Deep Research: billed at the rates of a Gemini model that Google does not name - the price is an estimate
  {
    id: 'models/deep-research-preview-04-2026',
    labelOverride: 'Deep Research Preview (2026-04)',
    pubDate: '20260421',
    chatPrice: gemini25ProPricing,
    interfaces: IF_AGENT,
    parameterSpecs: [{ paramId: 'llmVndGeminiAgentViz' }],
  },
  {
    id: 'models/deep-research-max-preview-04-2026',
    labelOverride: 'Deep Research Max Preview (2026-04)',
    pubDate: '20260421',
    chatPrice: gemini25ProPricing,
    interfaces: IF_AGENT,
    parameterSpecs: [{ paramId: 'llmVndGeminiAgentViz' }],
  },


  /// Generation 2.5, Flash and special models

  {
    hidden: true, // routed to 3.5 Flash-Lite
    id: 'models/gemini-2.5-flash',
    labelOverride: 'Gemini 2.5 Flash',
    pubDate: '20250617',
    deprecated: '2026-12-01',
    chatPrice: gemini35FlashLitePricing,
    interfaces: IF_35, // of 3.5 Flash-Lite
    parameterSpecs: _chatParams25(), // on this id 3.5 Flash-Lite takes a budget, 0 included
    benchmark: { cbaElo: 1409 },
  },
  {
    hidden: true, // needs a client that runs its browser actions (screenshots, clicks, typing), which the app does not have
    id: 'models/gemini-2.5-computer-use-preview-10-2025',
    labelOverride: 'Gemini 2.5 Computer Use Preview 10-2025',
    pubDate: '20251007',
    deprecated: '2026-07-28', // still answers
    chatPrice: gemini25ProPricing, // not on the pricing page
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_GEM_CodeExecution],
    parameterSpecs: [
      { paramId: 'llmVndGeminiThinkingBudget' },
      { paramId: 'llmVndGeminiComputerUse' }, // required: the model 400s without the tool
    ],
  },

  // Spatial reasoning, text out: points as [y,x] and boxes as [ymin,xmin,ymax,xmax], in JSON, 0-1000
  {
    id: 'models/gemini-robotics-er-2-preview',
    labelOverride: 'Gemini Robotics-ER 2 Preview',
    pubDate: '20260730',
    chatPrice: geminiRoboticsER2Pricing,
    interfaces: IF_35,
    parameterSpecs: _chatParams('minimal', 'low', 'medium', 'high'),
  },
  {
    hidden: true, // superseded by the Nano Banana 2 family
    id: 'models/gemini-2.5-flash-image',
    labelOverride: 'Nano Banana',
    pubDate: '20251002',
    deprecated: '2027-03-15',
    chatPrice: { input: 0.30, output: 2.50 }, // images $30.00: 1K $0.039
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision],
    parameterSpecs: [{ paramId: 'llmVndGeminiAspectRatio', enumValues: GEM_IMAGE_AR_NO_EXTREMES }],
  },


  /// Speech

  {
    id: 'models/gemini-3.8-flash-tts',
    labelOverride: 'Gemini 3.8 Flash TTS',
    pubDate: '20260922',
    chatPrice: gemini38FlashTTSPricing,
    interfaces: IF_TTS,
  },
  {
    id: 'models/gemini-3.8-flash-lite-tts',
    labelOverride: 'Gemini 3.8 Flash-Lite TTS',
    pubDate: '20260922',
    chatPrice: gemini38FlashLiteTTSPricing,
    interfaces: IF_TTS,
  },
  // 400s without a voice
  {
    hidden: true, // superseded by the 3.8 speech models
    id: 'models/gemini-3.1-flash-tts-preview',
    labelOverride: 'Gemini 3.1 Flash TTS Preview',
    pubDate: '20260415',
    deprecated: '2027-01-30',
    chatPrice: gemini31FlashTTSPricing,
    interfaces: IF_TTS,
  },
  {
    hidden: true, // superseded by the 3.8 speech models
    id: 'models/gemini-2.5-flash-preview-tts',
    pubDate: '20250520',
    deprecated: '2027-01-30',
    chatPrice: gemini25FlashPreviewTTSPricing,
    interfaces: IF_TTS,
  },


  /// Generation 2.5, Flash-Lite - closed to new users (404)

  {
    hidden: true, // superseded by 3.5 Flash-Lite, not deprecated
    id: 'models/gemini-2.5-flash-lite',
    labelOverride: 'Gemini 2.5 Flash-Lite',
    pubDate: '20250722',
    chatPrice: gemini25FlashLitePricing,
    interfaces: IF_25,
    parameterSpecs: _chatParams25(),
    benchmark: { cbaElo: 1375 },
  },


  /// Gemma

  {
    id: 'models/gemma-4-31b-it',
    pubDate: '20260402',
    interfaces: IF_GEMMA,
    parameterSpecs: _gemmaParams,
    chatPrice: geminiExpFree,
    benchmark: { cbaElo: 1452 },
  },
  {
    hidden: true, // the smaller one, MoE
    id: 'models/gemma-4-26b-a4b-it',
    pubDate: '20260402',
    interfaces: IF_GEMMA,
    parameterSpecs: _gemmaParams,
    chatPrice: geminiExpFree,
    benchmark: { cbaElo: 1437 },
  },

]);


export function geminiValidateModelDefs_DEV(apiModels: GeminiWire_API_Models_List.Model[]): void {
  if (DEV_DEBUG_GEMINI_MODELS) {
    // Filter to chat-capable models first, then check for stale/unknown definitions
    const chatModelIds = apiModels.filter(geminiFilterModels).map(m => m.name);
    const knownIds = _knownGeminiModels.filter(m => !filterLyingModelNames.includes(m.id) && !filterNotFoundModelNames.includes(m.id)).map(m => m.id);
    llmDevCheckModels_DEV('Gemini', chatModelIds, knownIds);
  }

}


/**
 * Checks if Gemini has updated the API.

 * Compares wireModels with parsedModels for missing or mismatched parsed data.
 * @param wireModels is the raw API response from Gemini, containing the .models[] array
 * @param parsedModels is the parsed models array, which should match the wireModels
 */
export function geminiValidateParserOutput_DEV(wireModels: unknown, parsedModels: object[]): void {

  if (DEV_DEBUG_GEMINI_MODELS) {

    // ensure wireModels has .models array
    if (!wireModels || !Array.isArray((wireModels as any)?.models)) {
      console.log('[DEV] Gemini: wireModels.models is not an array', wireModels);
      return;
    }

    // find differences between wireModels and parsedModels using JSON.stringify
    const wireModelsJson = JSON.stringify((wireModels as any).models);
    const parsedModelsJson = JSON.stringify(parsedModels);
    if (wireModelsJson !== parsedModelsJson)
      console.log('[DEV] Gemini: wireModels and parsedModels do not match!', wireModelsJson, parsedModelsJson);

  }

}


export function geminiFilterModels(geminiModel: GeminiWire_API_Models_List.Model): boolean {
  const isAllowed = !filterUnallowedNames.some(name => geminiModel.displayName.includes(name));
  const isChatSupported = (geminiModel.supportedGenerationMethods ?? []).some(iface => geminiChatInterfaces.includes(iface));
  const isWhatItSaysItIs = !filterLyingModelNames.includes(geminiModel.name);
  const isReachable = !filterNotFoundModelNames.includes(geminiModel.name); // drop API-listed but 404-on-use models
  return isAllowed && isChatSupported && isWhatItSaysItIs && isReachable;
}


const _sortOderIdPrefix: string[] = [
  // Gemini 4 family above everything (both id dialects)
  'models/gemini-4-carbon',
  'models/gemini-4-argon',
  'models/gemini-4-neon',
  'models/gemini-4-helium',
  'models/gemini-helium',
  'models/gemini-4-',
  'models/gemini-4.',
  'models/gemini-3.8-flash',
  'models/gemini-3.8-',
  'models/gemini-3.8',
  'models/gemini-3.7-flash',
  'models/gemini-3.7-',
  'models/gemini-3.7',
  'models/gemini-3.6-flash',
  'models/gemini-3.6-',
  'models/gemini-3.6',
  'models/gemini-3.5-flash',
  'models/gemini-3.5-flash-lite',
  'models/gemini-3.5-',
  'models/gemini-3.5',
  'models/gemini-3.1-pro-preview',
  'models/gemini-3.1-pro-preview-customtools',
  'models/gemini-omni-1.2-flash',
  'models/gemini-omni-1.1-flash',
  'models/gemini-omni-flash-preview',
  'models/gemini-nano-banana-3',
  'models/gemini-nano-banana-2.1',
  'models/gemini-nano-banana-',
  'models/gemini-3.1-flash-image',
  'models/gemini-3.1-flash-image-preview',
  'models/gemini-3.1-flash-lite-image',
  'models/gemini-3.1-flash-lite',
  'models/gemini-3.1-flash-lite-preview',
  'models/gemini-3.1-flash-tts-preview',
  'models/gemini-3.1-',
  'models/gemini-3.1',
  'models/gemini-3-pro-image',
  'models/gemini-3-pro-image-preview',
  'models/nano-banana-pro-preview',
  'models/gemini-3-flash-preview',
  'models/gemini-3-pro',
  'models/gemini-3-',

  'models/gemini-2.5-pro',
  'models/gemini-2.5-pro-preview',
  'models/gemini-2.5-pro-',
  'models/gemini-2.5-pro-preview-tts',

  'models/antigravity-',

  'models/deep-research-max-preview',
  'models/deep-research-preview',

  'models/gemini-2.5-flash',
  'models/gemini-2.5-flash-image',
  'models/gemini-2.5-flash-',
  'models/gemini-2.5-flash-preview-tts',

  'models/gemini-2.5-flash-lite',
  'models/gemini-2.5-flash-lite-',

  'models/gemini-robotics',

  'models/gemma-4-',
  'models/gemma',
] as const;

export function geminiSortModels(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  // links to the bottom
  const aIsLink = a.label.startsWith('🔗');
  const bIsLink = b.label.startsWith('🔗');
  if (aIsLink && !bIsLink) return 1;
  if (!aIsLink && bIsLink) return -1;

  // by the order above, an exact id before its family
  const aExactIdx = _sortOderIdPrefix.findIndex(p => a.id === p);
  const bExactIdx = _sortOderIdPrefix.findIndex(p => b.id === p);
  const aLastIdx = _sortOderIdPrefix.findLastIndex(p => a.id.startsWith(p));
  const bLastIdx = _sortOderIdPrefix.findLastIndex(p => b.id.startsWith(p));
  const aSortIdx = aExactIdx >= 0 ? aExactIdx : aLastIdx;
  const bSortIdx = bExactIdx >= 0 ? bExactIdx : bLastIdx;

  if (aSortIdx !== -1 && bSortIdx !== -1) {
    if (aSortIdx < bSortIdx) return -1;
    if (aSortIdx > bSortIdx) return 1;
  }

  // sort by label descending
  return b.label.localeCompare(a.label);
}


/**
 * Converts Gemini API model to ModelDescriptionSchema. Combines API data with local overrides.
 * NOTE: Keep optional fields in sync with fromManualMapping (models.mappings.ts)
 */
export function geminiModelToModelDescription(geminiModel: GeminiWire_API_Models_List.Model): ModelDescriptionSchema | null {
  const { description, displayName, name: modelId, supportedGenerationMethods = [] } = geminiModel;

  // handle unsupported interfaces
  const hasChatInterfaces = supportedGenerationMethods.some(iface => geminiChatInterfaces.includes(iface));
  if (!hasChatInterfaces) {
    if (DEV_DEBUG_GEMINI_MODELS)
      console.log(`[DEV] geminiModelToModelDescription: no chat interfaces (${supportedGenerationMethods.join(', ')}) for model ${modelId} (${displayName}) - skipping.`);
    return null; // skip models without chat interfaces
  }


  // find known manual mapping
  const knownModel = _knownGeminiModels.find(m => m.id === modelId);
  if (!knownModel && DEV_DEBUG_GEMINI_MODELS)
    console.log('[DEV] geminiModelToModelDescription: unknown model', modelId, geminiModel);

  // handle symlinks
  let label = knownModel?.symLink
    ? `🔗 ${knownModel?.labelOverride || displayName} -> ${knownModel.symLink}`
    : knownModel?.labelOverride || displayName;

  // an unknown model gets no '[?]': the list says what it is and how large (see llmsLabelUncurated)

  // handle hidden models
  const hidden = knownModel?.hidden || !!knownModel?.symLink || !hasChatInterfaces;

  // context window
  const { inputTokenLimit, outputTokenLimit } = geminiModel;
  const contextWindow = knownModel?.contextWindow ?? inputTokenLimit + outputTokenLimit;

  // the sampling defaults are shown, not sent: the API applies them when a request names none
  const { version, topK, topP, temperature } = geminiModel;
  const descriptionLong = (description || 'No description.') + ` (Version: ${version}, Defaults: temperature=${temperature}, topP=${topP}, topK=${topK}, interfaces=[${supportedGenerationMethods.join(',')}])`;

  // use known interfaces, or add chat if this is a generateContent model
  const interfaces: ModelDescriptionSchema['interfaces'] = knownModel?.interfaces || [];
  if (!interfaces.length && hasChatInterfaces) {
    // newer models get good capabilities by default
    interfaces.push(LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn);
  }

  return {
    id: modelId,
    label: label,
    pubDate: knownModel?.pubDate ?? formatPubDate(), // today, until the model has a row
    description: descriptionLong,
    contextWindow: contextWindow,
    maxCompletionTokens: knownModel?.maxCompletionTokens ?? outputTokenLimit,
    interfaces,
    parameterSpecs: knownModel?.parameterSpecs,
    benchmark: knownModel?.benchmark,
    chatPrice: knownModel?.chatPrice,
    hidden,
  };
}


const _hardcodedGeminiVariants: ModelVariantMap = {};

export function geminiModelsAddVariants(models: ModelDescriptionSchema[]): ModelDescriptionSchema[] {
  return models.reduce(createVariantInjector(_hardcodedGeminiVariants, 'after'), [] as ModelDescriptionSchema[]);
}


// -- Gemini-through-OpenRouter Vendor Lookup --

const _ORT_GEM_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
  LLM_IF_Outputs_Image, // for the image models without image parameters, which would imply it
  LLM_IF_HOTFIX_StripImages, LLM_IF_HOTFIX_Sys0ToUsr0, LLM_IF_NoTemperature, // fixes applied by the client
] as const);

const _ORT_GEM_PARAM_ALLOWLIST: ReadonlySet<string> = new Set([
  'llmVndGeminiThinkingBudget', 'llmVndGemEffort', // OR supports Gemini thinking
  'llmVndGeminiAspectRatio', 'llmVndGeminiImageSize', // OR supports Gemini image generation
] as const satisfies DModelParameterId[]);

/**
 * Lookup for OpenRouter: match an OR Google model ID to a known hardcoded Gemini model
 * @param orModelName - The model name after stripping 'google/' prefix (e.g. 'gemini-2.5-pro')
 */
export function llmOrtGemLookup(orModelName: string): OrtVendorLookupResult | undefined {

  // exact, else by prefix
  const nativePrefix = 'models/' + orModelName;
  const knownModel = _knownGeminiModels.find(m => m.id === nativePrefix)
    || _knownGeminiModels.find(m => m.id.startsWith(nativePrefix + '-') && !m.symLink);
  if (!knownModel?.interfaces) return undefined;

  // allowlists on interfaces and parameter specs
  const interfaces = knownModel.interfaces.filter(i => _ORT_GEM_IF_ALLOWLIST.has(i));

  const parameterSpecs = knownModel.parameterSpecs
    ?.filter(spec => _ORT_GEM_PARAM_ALLOWLIST.has(spec.paramId))
    .map(spec => (spec.paramId === 'llmVndGeminiAspectRatio' && !spec.enumValues && knownModel.id === 'models/gemini-3.1-flash-lite-image')
      ? { ...spec, enumValues: GEM_IMAGE_AR_NO_EXTREMES } // OpenRouter 400s 1:4, 4:1, 1:8, 8:1 on Nano Banana 2 Lite (native accepts them)
      : { ...spec });

  return { pubDate: knownModel.pubDate, interfaces, parameterSpecs };
}
