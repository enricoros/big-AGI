import type { GeminiWire_API_Models_List } from '~/modules/aix/server/dispatch/wiretypes/gemini.wiretypes';

import type { DModelParameterId } from '~/common/stores/llms/llms.parameters';
import { LLM_IF_GEM_CodeExecution, LLM_IF_GEM_Interactions, LLM_IF_HOTFIX_NoStream, LLM_IF_NoTemperature, LLM_IF_HOTFIX_StripImages, LLM_IF_HOTFIX_StripSys0, LLM_IF_HOTFIX_Sys0ToUsr0, LLM_IF_Inputs_Video, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision, LLM_IF_Outputs_Audio, LLM_IF_Outputs_Image, LLM_IF_Outputs_NoText } from '~/common/stores/llms/llms.types';
import { Release } from '~/common/app.release';

import type { ModelDescriptionSchema, OrtVendorLookupResult } from '../llm.server.types';
import { createVariantInjector, ModelVariantMap } from '../llm.server.variants';
import { llmsDefineModels, formatPubDate, llmDevCheckModels_DEV } from '../models.mappings';


// dev options
const DEV_DEBUG_GEMINI_MODELS = (Release.TenantSlug as any) === 'staging' /* ALSO IN STAGING! */ || Release.IsNodeDevBuild;


// supported interfaces
const geminiChatInterfaces: NonNullable<GeminiWire_API_Models_List.Model['supportedGenerationMethods']> = ['generateContent'];

// unsupported interfaces
const filterUnallowedNames = [
  'Legacy',
  'Lyria', // also drops lyria-3-{clip,pro}-preview (2026-07: music generation via generateContent, audio output unsupported)
  'Transcribe', // gemini-3.5-transcribe(-live): STT for ASRx via the Interactions transcription surface (see asrx transcribe-gemini.ts) - its generateContent accepts and bills the audio but returns an EMPTY part (verified 2026-08-28), so it must not surface as a chat model
];
// const filterUnallowedInterfaces: GeminiWire_API_Models_List.Model['supportedGenerationMethods'] = [
//   'generateAnswer',     // e.g. removes "models/aqa"
//   'embedContent',       // e.g. removes "models/embedding-001"
//   'embedText',          // e.g. removes "models/text-embedding-004"
//   'predict',            // e.g. removes "models/imagen-3.0-generate-002" (appeared on 2025-02-09)
//   'predictLongRunning', // e.g. removes "models/veo-2.0-generate-001" (appeared on 2025-04-10)
// ];
const filterLyingModelNames: GeminiWire_API_Models_List.Model['name'][] = [
  // new symlinks that are too vague and high risk; let the user pick the correct model
  'models/gemini-pro-latest',
  'models/gemini-flash-latest',
  'models/gemini-flash-latest-high-res-exp', // same displayName as the plain alias, routed to gemini-3.8-flash (2026-09-02); unlisted + 404 as of 2026-10-21
  'models/gemini-flash-lite-latest',
  'models/antigravity-preview-latest', // Interactions-only (generateContent 400s); the dated agents are curated, uncurated this would surface as a broken chat model
];

// Not-found guards: ids the list API no longer returns and that hard-404 on generateContent (verified
// 2026-08-13). Their _knownGeminiModels defs are expunged; kept only so a re-listing by Google stays hidden.
const filterNotFoundModelNames: GeminiWire_API_Models_List.Model['name'][] = [
  'models/gemini-robotics-er-1.5-preview',
  'models/gemini-2.0-flash-lite-001',
  'models/gemini-2.0-flash-lite',
  'models/gemini-2.0-flash',
  'models/gemini-2.0-flash-001', // 404 as of 2026-07-22 (June 1, 2026 shutdown finally enforced)
  'models/gemini-3-pro-preview', // 404 as of 2026-07-22 (was silently routed to gemini-3.1-pro-preview since 2026-03-09)
  'models/gemini-robotics-er-1.6-preview', // 404 as of 2026-08-31 (shutdown date enforced same-day; stale list replicas still flicker it)
];


/* Manual models details
   Gemini Name Mapping example:
   - Latest version    gemini-1.0-pro-latest    <model>-<generation>-<variation>-latest
   - Latest stable     version  gemini-1.0-pro  <model>-<generation>-<variation>
   - Stable versions   gemini-1.0-pro-001       <model>-<generation>-<variation>-<version>

   Gemini capabilities chart (updated 2026-06-16):
   - [table stakes] System instructions
   - JSON Mode, with optional JSON Schema
   - Adjustable Safety Settings
   - Caching
   - Tuning
   - Function calling, with configuration
   - Code execution
   - Thinking / Reasoning with thinking budget
   - Audio generation
   - Live API
   - Native Audio (dialog models)
   - Text-to-Speech models
*/

// Experimental Gemini models are Free of charge
const geminiExpFree: ModelDescriptionSchema['chatPrice'] = {
  input: 'free', output: 'free',
};


// Pricing based on https://aistudio.google.com/docs/pricing (November 17, 2026)

// NOTE(2027-01-01): 3.8/3.6 Flash, 3.8 Flash(-Lite) TTS and Robotics-ER 2 introductory pricing expires December 31, 2026 -
// flip those consts to the list prices in their comments

// Google Search grounding: $14 / 1K queries after 5,000 free per month, shared across the Gemini 3+ models
const GEM_PRICE_TOOLS: NonNullable<ModelDescriptionSchema['chatPrice']>['tools'] = { webSearch: 14 };

const gemini4ArgonPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 4.00, // no >200k tier or per-modality split
  output: 20.00, // including thinking tokens
  cache: { read: 0.20 }, // implicit caching only (explicit not supported)
  tools: GEM_PRICE_TOOLS,
};

const gemini4NeonPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 3.00, // no introductory price; no >200k tier or per-modality split
  output: 15.00, // including thinking tokens
  cache: { read: 0.15 }, // implicit caching only (explicit not supported)
  tools: GEM_PRICE_TOOLS,
};

const gemini4HydrogenPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.50, // no >200k tier or per-modality split
  output: 7.50, // including thinking tokens
  cache: { read: 0.075 }, // implicit caching only (explicit not supported)
  tools: GEM_PRICE_TOOLS,
};

const gemini38FlashPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.75, // introductory through 2026-12-31, then $1.50 - same promo as 3.7/3.6 Flash; no per-modality split stated
  output: 3.75, // including thinking tokens; $7.50 from 2027-01-01
  cache: { read: 0.075 }, // $0.15 from 2027-01-01; storage $0.50/MTok-hour -> $1.00 (not tracked here)
  tools: GEM_PRICE_TOOLS,
};

const gemini36FlashPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.75, // introductory through 2026-12-31 (extended to 3.6 alongside the 3.7 launch), then $1.50; no per-modality split stated
  output: 3.75, // including thinking tokens; $7.50 from 2027-01-01 - list price stays cheaper than 3.5 Flash's $9.00
  cache: { read: 0.075 }, // $0.15 from 2027-01-01; storage $0.50/MTok-hour -> $1.00 (not tracked here)
  tools: GEM_PRICE_TOOLS,
};

const gemini35FlashLitePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.30, // all modalities, no per-modality split
  output: 2.50, // including thinking tokens
  cache: { read: 0.03 },
  tools: GEM_PRICE_TOOLS,
};

// Gemini Omni Flash (video generation), paid-tier only. Official (2026-06/07):
//  - input  $1.50/MTok (text / image / video / audio)
//  - output $9.00/MTok text (incl. thinking) OR $17.50/MTok video (5,792 tok/s of 720p, ~$0.10/s)
// Our pricing model has a single output rate, not per-modality. A video-gen model's output is ~98%
// video tokens (verified 2026-07-01: 57,920 of 58,948 output tokens were video), so we price output at
// the VIDEO rate - the dominant modality. This slightly over-charges the tiny text/thinking slice.
// Omni 1.1 (2026-08-27) adds resolution tiers (360p $0.03/s draft, 1080p $0.15/s, 4K $0.30/s); 720p
// stays $0.10/s, so this single-rate approximation is unchanged at the default resolution.
const geminiOmniPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.50,
  output: 17.50,
};

// Gemini Omni 1.2 Flash: same single-rate approximation at the video rate, 30% lower than 1.1 ($12.00/MTok, ~$0.07/s of 720p);
// text output (incl. thinking) $9.00/MTok
const geminiOmni12Pricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.50,
  output: 12.00,
};

const gemini31FlashLitePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.25, // text/image/video; audio is $0.50 but we don't differentiate yet
  output: 1.50,
  cache: { read: 0.025 }, // text/image/video; audio is $0.05 but we don't differentiate yet
  tools: GEM_PRICE_TOOLS,
};

// Nano Banana 3 and 2.1: one rate card (pricing page, 2026-12-08)
const geminiNanoBananaPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.50, // text/image/video input
  output: 7.50, // text and thinking output
  tools: GEM_PRICE_TOOLS,
  // FUTURE (kb/modules/LLM-pricing-direction.md, disjoint output classes): image output is $30.00/MTok, and this shape has one
  // output rate - so a generated image is costed at the text rate, 4x under. Per image, by size:
  // - 1K $0.0336 [1120 tok], 2K $0.0504 [1680 tok], 4K $0.113 [3780 tok], 8K $0.3402 [11340 tok] (8K: Nano Banana 3 only, by upscale)
};

const gemini31FlashImagePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // text/image input
  output: 3.00, // text/thinking output
  tools: GEM_PRICE_TOOLS,
  // NOTE: Additional image-specific pricing (not yet supported in schema):
  // - Image output: $60.00/MTok ($0.045/image 0.5K, $0.067/image 1K, $0.101/image 2K, $0.151/image 4K)
};

const gemini31FlashLiteImagePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.25, // text/image/video input (same as 3.1 Flash-Lite)
  output: 1.50, // text and thinking output (same as 3.1 Flash-Lite)
  // NOTE: Additional image-specific pricing (not yet supported in schema) - exactly half the Nano Banana 2 rate:
  // - Image output: $30.00/MTok ($0.022/image 0.5K [747 tok], $0.034/image 1K [1120 tok], $0.050/image 2K [1680 tok], $0.076/image 4K [2520 tok])
  //   The 1K equivalent ($0.0336) is official; 0.5K/2K/4K computed from the shared per-resolution token counts.
};

const gemini30ProPricing: ModelDescriptionSchema['chatPrice'] = {
  input: [{ upTo: 200000, price: 2.00 }, { upTo: null, price: 4.00 }],
  output: [{ upTo: 200000, price: 12.00 }, { upTo: null, price: 18.00 }],
  cache: { read: [{ upTo: 200000, price: 0.20 }, { upTo: null, price: 0.40 }] },
  tools: GEM_PRICE_TOOLS,
};

const gemini30ProImagePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 2.00, // text/image input - flat, no >200k tier (Google prices image models flat; context is 128k anyway)
  output: 12.00, // text/thinking output - flat, no >200k tier
  tools: GEM_PRICE_TOOLS,
  // NOTE: Additional image-specific pricing (not yet supported in schema):
  // - Image input: $2.00/MTok ($0.0011/image)
  // - Image output: $120.00/MTok ($0.134/image 1K/2K, $0.24/image 4K)
};

const gemini30FlashPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // text/image/video; audio is $1.00 but we don't differentiate yet
  output: 3.00,
  cache: { read: 0.05 }, // text/image/video; audio is $0.10 but we don't differentiate yet
  tools: GEM_PRICE_TOOLS,
};

const gemini25ProPricing: ModelDescriptionSchema['chatPrice'] = {
  input: [{ upTo: 200000, price: 1.25 }, { upTo: null, price: 2.50 }],
  output: [{ upTo: 200000, price: 10.00 }, { upTo: null, price: 15.00 }],
  cache: { read: [{ upTo: 200000, price: 0.125 }, { upTo: null, price: 0.25 }] },
};

const gemini25FlashPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.30, // text/image/video; audio is $1.00 but we don't differentiate yet
  output: 2.50, // including thinking tokens
  cache: { read: 0.03 }, // text/image/video; audio is $0.10 but we don't differentiate yet
};

// REMOVED: gemini25FlashPreviewPricing (was same as gemini25FlashPricing, no longer used)

const gemini25FlashLitePricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.10, // text/image/video; audio is $0.30 but we don't differentiate yet
  output: 0.40, // including thinking tokens
  cache: { read: 0.01 }, // text/image/video; audio is $0.03 but we don't differentiate yet
};

// REMOVED: gemini25FlashLitePreviewPricing (preview shut down, was same as gemini25FlashLitePricing)
// REMOVED: gemini25FlashNativeAudioPricing (dialog models no longer supported)

const gemini25FlashPreviewTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // text input
  // output: 10.00, // AUDIO - not ready for audio output yet, as of 2025-05-27
};

const gemini25ProPreviewTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.00, // text input
  // output: 20.00, // AUDIO - not ready for audio output yet, as of 2025-05-27
};

const gemini31FlashTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.00, // text input
  output: 20.00, // AUDIO (all output tokens, 25 tok/s of audio)
};

const gemini38FlashTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // text input; introductory through 2026-12-31, then $1.00
  output: 9.00, // AUDIO (all output tokens, 25 tok/s of audio); $18.00 from 2027-01-01
  cache: { read: 0.125 }, // $0.25 from 2027-01-01
};

const gemini38FlashLiteTTSPricing: ModelDescriptionSchema['chatPrice'] = {
  input: 0.50, // text input; introductory through 2026-12-31, then $1.00
  output: 6.00, // AUDIO (all output tokens, 25 tok/s of audio); $12.00 from 2027-01-01
  cache: { read: 0.125 }, // $0.25 from 2027-01-01
};

// REMOVED: geminiRoboticsER16Pricing (ER 1.6 shut down August 31, 2026)

const geminiRoboticsER2Pricing: ModelDescriptionSchema['chatPrice'] = {
  input: 1.00, // introductory through 2026-12-31, then $2.00 (2x over ER 1.6); flat rate for text/image/video/audio (no audio split, unlike ER 1.6)
  output: 5.00, // including thinking tokens; $10.00 from 2027-01-01
  cache: { read: 0.10 }, // $0.20 from 2027-01-01; caching is new vs ER 1.6; storage $0.50/MTok-hour -> $1.00 (not tracked here)
  tools: GEM_PRICE_TOOLS,
};

// REMOVED: gemini20FlashLivePricing (model shut down December 9, 2025)
// REMOVED: gemini20FlashPricing, gemini20FlashLitePricing (2.0 Flash family defs expunged 2026-08-13, gone from the list API)


const IF_25 = [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_GEM_CodeExecution, LLM_IF_OAI_PromptCaching, LLM_IF_Inputs_Video];
const IF_30 = [...IF_25]; // Note: Gemini 3 Developer Guide recommends temperature=1.0, the default the API applies when none is sent
const IF_40 = [...IF_30, LLM_IF_NoTemperature]; // Gemini 4 ignores sampling controls

// Image models: the ratios every Gemini image model takes - Nano Banana Pro and Nano Banana (2.5) 400 on the 1:4/4:1/1:8/8:1
// that only the Nano Banana 2 family accepts (verified 2026-10-06, natively and through OpenRouter)
export const GEM_IMAGE_AR_NO_EXTREMES: string[] = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];

// Gemini Thinking Control (as of 2026-11-18):
// - Gemini 3+ models use `thinkingLevel` (llmVndGemEffort) - NOT thinkingBudget.
//   Levels are per-model (docs thinking page table): 4 Carbon/Argon + 3.8/3.7 Flash=['low','medium','high'] (default 'medium'; 'minimal' 400s),
//   3.6/3.5 Flash + 3.5 Flash-Lite=['minimal','low','medium','high'] (Flash default 'medium'), 3.1 Pro/3 Pro=['low','medium','high'] (default 'high').
//   Pro does not support disabling thinking. Flash's 'minimal' does not guarantee thinking is off.
//   4 Neon/Hydrogen=['low','medium','high','xhigh'] (default 'high'; 'minimal' 400s) - the only models with 'xhigh' (400s on 4 Carbon/Argon and 3.8 Flash).
//   The Gemini 4 models also pass 'max' through enum validation: undocumented, and they think like the default level - do NOT expose.
// - Gemini 2.5 models use `thinkingBudget` (llmVndGeminiThinkingBudget) - NOT thinkingLevel.
//   Budget=0 disables thinking (Flash/Flash-Lite only; Pro cannot disable). Undefined = auto.
// Note: thinkingBudget is ACCEPTED on-wire by Gemini 3 models (3.6/3.7 verified 2026-08-13, 3.8 on 2026-09-02; 3.6 still 400'd it on
// 2026-07-22) but NOT honored as a budget: on 3.7, budget=0 does NOT disable thinking (~75 thought tokens) and values
// bucket to level-like behavior (0/512 -> ~low, 32768 -> ~high) - a compat shim. The docs prescribe thinkingLevel
// (the thinking page no longer documents thinkingBudget at all; latest-model migration: "Replace thinking_budget with
// the string enum thinking_level") - do NOT add thinkingBudget to Gemini 3 models.
// NOTE: LLM_IF_Outputs_Image is auto-implied by llmsAutoImplyInterfaces() from image parameterSpecs (llmVndGeminiAspectRatio, llmVndGeminiImageSize)


// --- Gemini Model ID inference (auto-derived from _knownGeminiModels) ---
export type LlmsGeminiModelId = typeof _knownGeminiModels[number]['id'];

type _GeminiModelDef = {
  id: string,
  labelOverride?: string,
  isPreview?: boolean,
  symLink?: string,
  deprecated?: string, // Gemini may provide deprecation dates
  // _delete removed - models are now physically removed from the list instead of marked for deletion
} & Pick<ModelDescriptionSchema, 'pubDate' | 'interfaces' | 'parameterSpecs' | 'chatPrice' | 'hidden' | 'benchmark'>
  & Partial<Pick<ModelDescriptionSchema, 'contextWindow'>> // set where input and output share one window - the list API reports them as separate limits
  & { pubDate: string /* make it required */ };

const _knownGeminiModels = llmsDefineModels<_GeminiModelDef>()([

  /// Generation 4

  // Gemini 4 Carbon (Stable) - Released November 10, 2026; the most capable Gemini 4 - Argon is the faster sibling, spending fewer tokens per turn
  // API surface and price card identical to Argon's (below): same thinking levels, tools, output and caching limits
  {
    id: 'models/gemini-4-carbon',
    labelOverride: 'Gemini 4 Carbon',
    pubDate: '20261110',
    chatPrice: gemini4ArgonPricing, // same card as Argon
    contextWindow: 1_048_576, // Gemini 4 shares one window across input, thinking and output
    interfaces: IF_40,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['low', 'medium', 'high'] }, // no 'minimal' (live 400); default 'medium' per docs
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1528 }, // gemini-4-carbon-high (LMArena 2026-12-15)
  },

  // Gemini 4 Argon (Stable) - Announced September 30, 2026 (Fairwind-gated); API GA October 13, 2026; DEPRECATED December 1, 2026:
  // from December 15, 2026 requests route to gemini-4-carbon (same price card; Carbon may spend more tokens per turn, Neon is the faster pick)
  // Verified live 2026-10-21: thinkingLevel ['low','medium','high'] ('minimal' 400s; default 'medium' per docs); thinkingBudget
  // accepted on-wire but not exposed (docs prescribe thinkingLevel); fn/search/url-context/code-exec/media-res/JSON schema/SSE OK;
  // text output only; implicit caching works, explicit caching 400s. Docs: sampling params ignored; sync output 64K (the list API
  // says 32K, 131K accepted on-wire); long decode to 1M only via Interactions background.
  {
    hidden: true, // superseded by gemini-4-carbon (auto-routed from 2026-12-15)
    id: 'models/gemini-4-argon',
    labelOverride: 'Gemini 4 Argon',
    pubDate: '20260930', // Fairwind access; API GA 2026-10-13
    deprecated: '2026-12-15',
    chatPrice: gemini4ArgonPricing,
    contextWindow: 1_048_576,
    interfaces: IF_40,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['low', 'medium', 'high'] }, // no 'minimal' (live 400); default 'medium' per docs
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1525 }, // gemini-4-argon-high (LMArena 2026-09-30, preliminary, CI +/-9)
  },

  // Gemini 4 Neon (Stable) - Released November 18, 2026; between Hydrogen and Carbon - paid tier only, Hydrogen's API surface
  {
    id: 'models/gemini-4-neon',
    labelOverride: 'Gemini 4 Neon',
    pubDate: '20261118',
    chatPrice: gemini4NeonPricing,
    contextWindow: 1_048_576,
    interfaces: IF_40,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['low', 'medium', 'high', 'xhigh'] }, // no 'minimal' (live 400); default 'high' per docs
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1511 }, // gemini-4-neon-xhigh (LMArena 2026-12-15)
  },

  // Gemini 4 Hydrogen (Stable) - Released November 12, 2026; everyday coding and agents - on the free tier per the pricing page, Carbon/Argon are not
  {
    id: 'models/gemini-4-hydrogen',
    labelOverride: 'Gemini 4 Hydrogen',
    pubDate: '20261112',
    chatPrice: gemini4HydrogenPricing,
    contextWindow: 1_048_576,
    interfaces: IF_40,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['low', 'medium', 'high', 'xhigh'] }, // no 'minimal' (live 400); default 'high' per docs
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1495 }, // gemini-4-hydrogen-xhigh (LMArena 2026-12-15)
  },


  /// Generation 3.8

  // 3.8 Flash (Stable) - Released September 2, 2026; successor to 3.7 Flash at the same price (intro through 2026-12-31)
  // Verified live 2026-09-02 (+ sweep): thinkingLevel ['low','medium','high'], 'minimal' 400s; thinkingBudget accepted
  // on-wire but not exposed (budget=0 == 'low', same as 3.7); fn/search/url-context/code-exec/media-res/JSON schema/SSE OK
  // '3.8 Flash Cyber' sibling: not on the API list (404 by id), Fairwind-gated
  {
    id: 'models/gemini-3.8-flash',
    labelOverride: 'Gemini 3.8 Flash',
    pubDate: '20260902',
    chatPrice: gemini38FlashPricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['low', 'medium', 'high'] }, // no 'minimal' (docs + live 400); default 'medium' per docs
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1496 }, // gemini-3.8-flash-high (LMArena 2026-12-15)
  },


  /// Generation 3.7

  // 3.7 Flash (Stable) - Released August 13, 2026; DEPRECATED October 8, 2026 (no shutdown date announced): requests auto-routed to gemini-3.8-flash
  {
    hidden: true, // superseded by gemini-3.8-flash (auto-routed)
    id: 'models/gemini-3.7-flash',
    labelOverride: 'Gemini 3.7 Flash',
    pubDate: '20260813',
    chatPrice: gemini38FlashPricing, // served as 3.8 Flash; 3.7 Flash dropped from the pricing page
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['low', 'medium', 'high'] }, // no 'minimal' (docs + live 400); default 'medium' per docs
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1488 }, // gemini-3.7-flash-high (LMArena 2026-09-30, preliminary, CI +/-5)
  },

  // REMOVED: models/gemini-3.7-flash-video-understanding-eap - EAP checkpoint of 3.7 Flash tuned for video
  // understanding, key-gated when surfaced 2026-08-14; unlisted and hard-404 (GET + generateContent) on the same
  // key as of 2026-08-17. Deliberately NOT deny-listed: a re-listing shows up as a DEV 'unknown model (add)', and
  // its API surface was identical to base 3.7 Flash, so the def can be re-created by copying the 3.7 Flash entry.


  /// Generation 3.6

  // 3.6 Flash (Stable) - Released July 21, 2026
  // Improved token efficiency and code/agentic planning capabilities, at a lower price point than 3.5 Flash
  // Verified live 2026-07-22: thinkingLevel all 4 levels ('minimal' disables thinking), fn/search/code-exec/media-res
  // all work; thinkingBudget 400'd then but is accepted on-wire as of 2026-08-13 (still not exposed - docs prescribe thinkingLevel)
  {
    id: 'models/gemini-3.6-flash',
    labelOverride: 'Gemini 3.6 Flash',
    pubDate: '20260721',
    chatPrice: gemini36FlashPricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1482 }, // gemini-3.6-flash-high (LMArena 2026-12-15)
  },


  /// Generation 3.5

  // 3.5 Flash (Stable) - Released May 19, 2026 (Google I/O 2026); DEPRECATED October 8, 2026 (no shutdown date announced): requests auto-routed to gemini-3.6-flash
  {
    hidden: true, // superseded by gemini-3.6-flash (auto-routed)
    id: 'models/gemini-3.5-flash',
    labelOverride: 'Gemini 3.5 Flash',
    pubDate: '20260519',
    chatPrice: gemini36FlashPricing, // served as 3.6 Flash; 3.5 Flash dropped from the pricing page
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1477 }, // gemini-3.5-flash-high (LMArena 2026-08-06; arena scores per-effort, 'high' variant)
  },

  // 3.5 Flash-Lite (Stable) - Released July 21, 2026
  // Low-latency, cost-effective subagent model for high-volume automation
  // Verified live 2026-07-22: thinkingLevel all 4 levels, no thinking by default on trivial prompts, thinkingBudget rejected (400), fn/search/code-exec/media-res all work
  {
    id: 'models/gemini-3.5-flash-lite',
    labelOverride: 'Gemini 3.5 Flash-Lite',
    pubDate: '20260721',
    chatPrice: gemini35FlashLitePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1455 }, // gemini-3.5-flash-lite (LMArena 2026-12-15)
  },


  /// Generation 3.1

  // 3.1 Pro (Preview) - Released February 19, 2026
  // First "point one" update - introduces 'medium' thinking level, improved agentic coding
  {
    id: 'models/gemini-3.1-pro-preview',
    labelOverride: 'Gemini 3.1 Pro Preview',
    pubDate: '20260219',
    isPreview: true,
    chatPrice: gemini30ProPricing, // same pricing as 3 Pro
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['low', 'medium', 'high'] }, // adds 'medium' vs 3 Pro's ['low', 'high']
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
      // { paramId: 'llmVndGeminiComputerUse' }, // we don't have the logic to handle this yet
    ],
    benchmark: { cbaElo: 1487 }, // gemini-3.1-pro-preview (LMArena 2026-09-30)
  },
  // 3.1 Pro (Preview) - Custom Tools variant - Released February 19, 2026
  // Better at prioritizing custom tools for users building with a mix of bash and tools
  {
    hidden: true, // specialized variant for custom tool prioritization
    id: 'models/gemini-3.1-pro-preview-customtools',
    labelOverride: 'Gemini 3.1 Pro Preview (Custom Tools)',
    pubDate: '20260219',
    isPreview: true,
    chatPrice: gemini30ProPricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['low', 'medium', 'high'] },
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1487 - 1 }, // -1 (deprio this variant) + gemini-3.1-pro-preview
  },

  // Nano Banana 3 (GA) - Released December 8, 2026; paid tier only. Nano Banana 2.1 stays, no shutdown date announced
  // Verified live 2026-12-08: thinkingLevel ['minimal','medium','high'] ('low' 400s; default 'medium'), all 14 aspect ratios,
  // sizes 1K/2K/4K, system instruction + function calling OK (the model page says no), Google Search with web and image search,
  // URL context and JSON mode 400, maxOutputTokens 400 ('max_output_tokens is not supported for this model')
  // Also takes size 8K and '<width>x<height>', not offered: an 8K answer is 33-49 MB, over what the Edge server route holds (128 MB)
  // Only this model takes imageConfig.background and imageConfig.task (UPSCALE, SVG_LAYERING), and mask parts: the others 400.
  // A prompt that asks for a transparent background gets an RGBA PNG without the field (3 of 3)
  {
    id: 'models/gemini-nano-banana-3',
    labelOverride: 'Nano Banana 3',
    pubDate: '20261208',
    chatPrice: geminiNanoBananaPricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'medium', 'high'] },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiAspectRatio' },
      { paramId: 'llmVndGeminiImageSize' },
    ],
    benchmark: undefined, // Non-benchmarkable because generates images
  },

  // Nano Banana 2.1 (GA) - Released October 6, 2026; successor to Nano Banana 2 (gemini-3.1-flash-image)
  // Verified live 2026-10-06: thinkingLevel ['minimal','medium','high'] ('low' 400s; default 'medium', thinks by default),
  // all 14 aspect ratios, sizes 1K/2K/4K ('512' 400s), system instruction + Google Search + function calling OK, code execution 400s
  {
    id: 'models/gemini-nano-banana-2.1',
    labelOverride: 'Nano Banana 2.1',
    pubDate: '20261006',
    chatPrice: geminiNanoBananaPricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'medium', 'high'] },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiAspectRatio' },
      { paramId: 'llmVndGeminiImageSize' },
    ],
    benchmark: undefined, // Non-benchmarkable because generates images
  },

  // 3.1 Flash Image (Stable / GA) - Released May 28, 2026 (graduated from preview); DEPRECATED October 6, 2026 (no shutdown date announced) -> Nano Banana 2.1
  // aka "Nano Banana 2" - high-efficiency image generation optimized for speed and high-volume use; supports video-to-image input
  // Verified live 2026-10-06: all 14 aspect ratios, sizes 512/1K/2K/4K ('512' not exposed: no other model takes it)
  {
    hidden: true, // superseded by gemini-nano-banana-2.1 - kept so users who already selected it still resolve until shutdown
    id: 'models/gemini-3.1-flash-image',
    labelOverride: 'Nano Banana 2',
    pubDate: '20260528',
    chatPrice: gemini31FlashImagePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'high'] },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiAspectRatio' },
      { paramId: 'llmVndGeminiImageSize' },
    ],
    benchmark: undefined, // Non-benchmarkable because generates images
  },

  // 3.1 Flash Image (Preview) - Released February 26, 2026; DEPRECATED: shutdown June 25, 2026 (announced May 28, 2026; still serving its own version as of 2026-10-21)
  {
    hidden: true, // superseded by GA gemini-3.1-flash-image - kept so users who already selected it still resolve until shutdown
    id: 'models/gemini-3.1-flash-image-preview',
    labelOverride: 'Nano Banana 2 Preview',
    pubDate: '20260226',
    isPreview: true,
    deprecated: '2026-06-25',
    chatPrice: gemini31FlashImagePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'high'] },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiAspectRatio' },
      { paramId: 'llmVndGeminiImageSize' },
    ],
    benchmark: undefined, // Non-benchmarkable because generates images
  },

  // 3.1 Flash-Lite Image (GA) - aka "Nano Banana 2 Lite" - Released June 30, 2026 (alongside Gemini Omni Flash); cost-efficient, ~4s image generation
  // Added after the parameter sweep surfaced it: sweep shows fn roundtrip + thinkingLevel ['minimal','high']. Without this def it fell
  // through to the generic fallback ([Chat,Vision,Fn], no params) and lost the thinking-level control. Modeled on gemini-3.1-flash-image.
  // displayName + token limits verified live 2026-07-10 via /v1beta/models; GA date per Google's API changelog.
  // Verified live 2026-10-06: all 14 aspect ratios; 1K only ('512'/'2K'/'4K' 400), so no llmVndGeminiImageSize
  // No Search grounding: any googleSearch tool 400s 'Search as tool is not enabled for this model', so no llmVndGeminiGoogleSearch
  {
    id: 'models/gemini-3.1-flash-lite-image',
    labelOverride: 'Nano Banana 2 Lite',
    pubDate: '20260630', // GA June 30, 2026 (announced with Gemini Omni Flash) - per Google's Gemini API changelog
    chatPrice: gemini31FlashLiteImagePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'high'] },
      { paramId: 'llmVndGeminiAspectRatio' },
    ],
    benchmark: undefined, // Non-benchmarkable because generates images
  },

  // 3.1 Flash-Lite (Stable) - Released May 7, 2026 (graduated from preview); shutdown May 7, 2027 -> 3.5 Flash-Lite
  // First Flash-Lite model in the Gemini 3 series - cost-efficient, high-throughput
  {
    id: 'models/gemini-3.1-flash-lite',
    labelOverride: 'Gemini 3.1 Flash-Lite',
    pubDate: '20260507',
    deprecated: '2027-05-07',
    chatPrice: gemini31FlashLitePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1433 }, // same lineage as gemini-3.1-flash-lite-preview (LMArena 2026-09-30)
  },

  // 3.1 Flash-Lite (Preview) - Released March 3, 2026; DEPRECATED: shutdown May 25, 2026 (as of 2026-07-22: still listed, silently routed to gemini-3.1-flash-lite)
  {
    hidden: true, // superseded by stable gemini-3.1-flash-lite (May 7, 2026)
    id: 'models/gemini-3.1-flash-lite-preview',
    labelOverride: 'Gemini 3.1 Flash-Lite Preview',
    pubDate: '20260303',
    isPreview: true,
    deprecated: '2026-05-25',
    chatPrice: gemini31FlashLitePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1433 }, // gemini-3.1-flash-lite-preview (LMArena 2026-09-30)
  },


  /// Generation 3.0

  // REMOVED: models/gemini-3-pro-preview (shut down March 9, 2026, silently routed to gemini-3.1-pro-preview; hard 404 as of 2026-07-22)

  // 3 Pro Image (Stable / GA) - Released May 28, 2026 (graduated from preview)
  {
    id: 'models/gemini-3-pro-image',
    labelOverride: 'Nano Banana Pro', // Marketing name for the technical model ID
    pubDate: '20260528',
    chatPrice: gemini30ProImagePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      // { paramId: 'llmVndGeminiShowThoughts' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiAspectRatio', enumValues: GEM_IMAGE_AR_NO_EXTREMES },
      { paramId: 'llmVndGeminiImageSize' },
    ],
    benchmark: undefined, // Non-benchmarkable because generates images
  },

  // 3.0 Pro Image (Preview) - Released November 20, 2025; DEPRECATED: shutdown June 25, 2026 (announced May 28, 2026; still serving its own version as of 2026-10-21)
  {
    hidden: true, // superseded by GA gemini-3-pro-image - kept so users who already selected it still resolve until shutdown
    id: 'models/gemini-3-pro-image-preview',
    labelOverride: 'Nano Banana Pro Preview',
    pubDate: '20251120',
    isPreview: true,
    deprecated: '2026-06-25',
    chatPrice: gemini30ProImagePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      // { paramId: 'llmVndGeminiShowThoughts' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiAspectRatio', enumValues: GEM_IMAGE_AR_NO_EXTREMES },
      { paramId: 'llmVndGeminiImageSize' },
    ],
    benchmark: undefined, // Non-benchmarkable because generates images
  },
  {
    id: 'models/nano-banana-pro-preview',
    labelOverride: 'Nano Banana Pro',
    pubDate: '20251120',
    symLink: 'models/gemini-3-pro-image',
    // copied from symlink target (GA)
    chatPrice: gemini30ProImagePricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      // { paramId: 'llmVndGeminiShowThoughts' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiAspectRatio', enumValues: GEM_IMAGE_AR_NO_EXTREMES },
      { paramId: 'llmVndGeminiImageSize' },
    ],
    benchmark: undefined, // Non-benchmarkable because generates images
  },

  // 3.0 Flash (Preview) - Released December 17, 2025; no shutdown date announced, replacement gemini-3.6-flash (deprecations page, 2026-10-20)
  {
    hidden: true, // legacy (pricing page) - outperformed by 3.6/3.8 Flash
    id: 'models/gemini-3-flash-preview',
    labelOverride: 'Gemini 3 Flash Preview',
    pubDate: '20251217',
    isPreview: true,
    chatPrice: gemini30FlashPricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] },
      { paramId: 'llmVndGeminiMediaResolution' },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
      // { paramId: 'llmVndGeminiComputerUse' }, // we don't have the logic to handle this yet
    ],
    benchmark: { cbaElo: 1473 }, // gemini-3-flash (LMArena 2026-07-22)
  },

  /// Generation 2.5

  // NOTE: since 2026-09-18 Google limits 2.5 access to users who actively used them before (2.5 Flash-Lite: not deprecated, served until further notice)

  // 2.5 Pro (Stable) - Released June 17, 2025; DEPRECATED November 2, 2026: from December 1, 2026 requests route to gemini-3.8-flash (at 3.8 Flash rates)
  {
    hidden: true,
    id: 'models/gemini-2.5-pro',
    labelOverride: 'Gemini 2.5 Pro',
    pubDate: '20250617',
    deprecated: '2026-12-01',
    chatPrice: gemini38FlashPricing, // served as 3.8 Flash (the response modelVersion); thinkingBudget values are mapped on the redirect
    interfaces: IF_25,
    parameterSpecs: [
      {
        paramId: 'llmVndGeminiThinkingBudget',
        rangeOverride: [128, 32768], // 2.5 Pro's own range (no 0 = thinking off); the 3.8 Flash redirect maps any budget
      },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1446 }, // gemini-2.5-pro
  },

  // REMOVED MODELS (no longer returned by API as of Jan 8, 2026):
  // - models/gemini-2.5-pro-preview-06-05
  // - models/gemini-2.5-pro-preview-05-06
  // - models/gemini-2.5-pro-preview-03-25

  // 2.5 Pro Preview TTS
  {
    hidden: true, // single-turn-only model - unhide and just send a message to make use of this
    id: 'models/gemini-2.5-pro-preview-tts',
    pubDate: '20250520',
    isPreview: true,
    deprecated: '2026-12-18',
    chatPrice: gemini25ProPreviewTTSPricing,
    interfaces: [
      LLM_IF_OAI_Chat, LLM_IF_OAI_Vision,
      LLM_IF_Outputs_Audio, LLM_IF_Outputs_NoText,
      LLM_IF_HOTFIX_StripSys0, // TTS: no system instruction
      LLM_IF_HOTFIX_NoStream, // TTS: no streaming - use generateContent instead
    ],
    benchmark: undefined, // TTS models are not benchmarkable
    // hidden: true, // audio outputs are unavailable as of 2025-05-27
  },

  // Managed Agents - require the Interactions API (agent path, not generateContent)

  // Gemini Omni 1.2 Flash - Released November 5, 2026. Video generation: clips up to 15s, extensions to a cumulative 30s,
  // first/last-frame interpolation. Interactions-only like 1.1 (generateContent 400s 'This model only supports Interactions
  // API'; audio input 400s 'Audio input modality is not enabled for this model').
  {
    id: 'models/gemini-omni-1.2-flash',
    labelOverride: 'Gemini Omni 1.2 Flash (video)',
    pubDate: '20261105',
    chatPrice: geminiOmni12Pricing, // output at the 720p default video rate
    interfaces: [
      LLM_IF_HOTFIX_Sys0ToUsr0,
      LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_GEM_Interactions,
    ],
    benchmark: undefined, // video generation, not benchmarkable on standard tests
  },

  // Gemini Omni 1.1 Flash - Released August 27, 2026; DEPRECATED: from December 3, 2026 requests route to gemini-omni-1.2-flash (at 1.2 rates). Video generation, the Omni family upgrade:
  // scenes extend in 10s increments to a cumulative 40s (was 3-10s), <=3s of style-reference footage
  // as input, per-resolution rates (360p draft .. 4K). Same Interactions MODEL-path dispatch as the
  // 1.0 preview below (the adapter's `isModelOmni` gate matches 'omni' in the id).
  {
    hidden: true, // superseded by gemini-omni-1.2-flash (2026-11-05) - kept resolvable for users who already selected it
    id: 'models/gemini-omni-1.1-flash',
    labelOverride: 'Gemini Omni 1.1 Flash (video)',
    pubDate: '20260827',
    deprecated: '2026-12-03',
    chatPrice: geminiOmniPricing, // output at the 720p default video rate - see the const note for the 1.1 resolution tiers
    interfaces: [
      LLM_IF_HOTFIX_Sys0ToUsr0,
      LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_GEM_Interactions,
    ],
    benchmark: undefined, // video generation, not benchmarkable on standard tests
  },

  // Gemini Omni Flash Preview - Released June 30, 2026; DEPRECATED: shutdown October 22, 2026 (-> Omni 1.1 Flash). EXPERIMENTAL video generation.
  // Text/image -> a short 720p video (3-10s, with baked-in audio). Rides the Interactions API but on the
  // MODEL path (not an agent): the adapter's `isOmni` gate sends `model` + omits store/background, and the
  // parser emits the inline mp4 as an EPHEMERAL video (played in-memory, NOT saved). Audio/video INPUT are
  // unsupported (verified 2026-07-01: "Audio input modality is not enabled"). Vision (image) input is used
  // for image-to-video. Output is billed by tokens (~58k for a short clip). See kb/modules/LLM-gemini-interactions.md.
  {
    hidden: true, // superseded by gemini-omni-1.1-flash (2026-08-27) - kept resolvable for users who already selected it
    id: 'models/gemini-omni-flash-preview',
    labelOverride: 'Gemini Omni Flash Preview (video)',
    pubDate: '20260630',
    isPreview: true,
    deprecated: '2026-10-22',
    chatPrice: geminiOmniPricing, // paid-tier only: input $1.50, output priced at the video rate $17.50/MTok (~$0.10/s of 720p)
    interfaces: [
      LLM_IF_HOTFIX_Sys0ToUsr0, //
      LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_GEM_Interactions, // Vision = image input (image-to-video); Interactions routes to the model-path video dispatch
    ],
    // parameterSpecs: [
    //   { paramId: 'llmVndGeminiVideoSeed' }, // generation_config.seed - the tunable Omni reliably honors (verified 2026-07-05)
    //   { paramId: 'llmVndGeminiAspectRatio' }, // -> generation_config.image_config.aspect_ratio (probed 'not enabled for this model', wired for live judgment)
    //   { paramId: 'llmVndGeminiImageSize' }, // -> generation_config.image_config.image_size (probed silently-ignored, wired for live judgment). temperature is implicit (LLM_IF_OAI_Chat), forwarded via model.temperature
    // ],
    benchmark: undefined, // video generation, not benchmarkable on standard tests
  },

  // Antigravity Agent Preview (09-2026) - Released Sep 17, 2026; replaces 05-2026
  // General-purpose managed agent: powered by Gemini 4 Hydrogen by default (selectable via agent_config.model, which we don't send),
  // runs inside a Google-hosted Linux sandbox with default tools (code_execution, google_search, url_context) plus file tools with
  // PascalCase params (write_to_file, replace_file_content, view_file, list_dir, find_by_name, grep_search). Interactions-only
  // (generateContent 400s). 1M context (compacted at ~135k), 64K output. Sandbox compute is not billed during the preview.
  // We send `environment: "remote"` (fresh sandbox per run) and `background: false`. See gemini.interactionsCreate.ts for the request shape.
  // Docs: https://ai.google.dev/gemini-api/docs/antigravity-agent
  {
    id: 'models/antigravity-preview-09-2026',
    labelOverride: 'Antigravity Agent Preview (2026-09)',
    pubDate: '20260914', // first seen on the list API; announced 2026-09-17
    isPreview: true,
    chatPrice: gemini4HydrogenPricing, // PAYG on underlying tokens - default model is gemini-4-hydrogen; tool/compute not billed during preview
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_GEM_Interactions],
    // No per-model parameters yet - default tool set is enabled implicitly. Future: a tools-allowlist parameter to restrict the default set.
    benchmark: undefined, // Agent harness, not benchmarkable on standard tests
  },

  // Antigravity Agent Preview (05-2026) - Released May 19, 2026; DEPRECATED: shutdown October 5, 2026 (replaced by 09-2026; still listed and serving as of 2026-10-21)
  {
    hidden: true, // superseded by antigravity-preview-09-2026 - kept resolvable for users who already selected it until shutdown
    id: 'models/antigravity-preview-05-2026',
    labelOverride: 'Antigravity Agent Preview (2026-05)',
    pubDate: '20260519',
    isPreview: true,
    deprecated: '2026-10-05',
    chatPrice: gemini38FlashPricing, // PAYG on underlying tokens - default model is gemini-3.8-flash; tool/compute not billed during preview
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_GEM_Interactions],
    benchmark: undefined, // Agent harness, not benchmarkable on standard tests
  },

  // Deep Research agents - require the Interactions API
  // Deep Research Preview - Released April 21, 2026 (latest)
  {
    id: 'models/deep-research-preview-04-2026',
    labelOverride: 'Deep Research Preview (2026-04)',
    pubDate: '20260421',
    isPreview: true,
    chatPrice: gemini25ProPricing, // pricing not explicitly listed; using 2.5 Pro as baseline
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_GEM_Interactions],
    parameterSpecs: [{ paramId: 'llmVndGeminiAgentViz' }],
    benchmark: undefined, // Deep research model, not benchmarkable on standard tests
    // 128K input, 64K output
  },

  // Deep Research Max Preview - Released April 21, 2026
  {
    id: 'models/deep-research-max-preview-04-2026',
    labelOverride: 'Deep Research Max Preview (2026-04)',
    pubDate: '20260421',
    isPreview: true,
    chatPrice: gemini25ProPricing, // baseline estimate (see note above)
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_GEM_Interactions],
    parameterSpecs: [{ paramId: 'llmVndGeminiAgentViz' }],
    benchmark: undefined, // Deep research model, not benchmarkable on standard tests
  },

  // Deep Research Pro Preview - Released December 11, 2025; DEPRECATED: shutdown October 23, 2026 (-> deep-research-preview-04-2026)
  {
    hidden: true, // yield to newer 2026-04 models
    id: 'models/deep-research-pro-preview-12-2025',
    labelOverride: 'Deep Research Pro Preview',
    pubDate: '20251211',
    isPreview: true,
    deprecated: '2026-10-23',
    chatPrice: gemini25ProPricing,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Reasoning, LLM_IF_GEM_Interactions],
    parameterSpecs: [{ paramId: 'llmVndGeminiAgentViz' }, { paramId: 'llmVndGeminiThinkingBudget' }],
    benchmark: undefined, // Deep research model, not benchmarkable on standard tests
    // Note: 128K input context, 64K output context
  },

  // REMOVED: models/gemini-2.5-flash-preview-09-2025 (shut down February 17, 2026, superseded by gemini-2.5-flash stable)

  // 2.5 Flash
  {
    hidden: true, // outperformed by 3 Flash Preview (1473 vs 1409) - DEPRECATED November 2, 2026: from December 1, 2026 requests route to gemini-3.5-flash-lite (at 3.5 Flash-Lite rates)
    id: 'models/gemini-2.5-flash',
    labelOverride: 'Gemini 2.5 Flash',
    pubDate: '20250617',
    deprecated: '2026-12-01',
    chatPrice: gemini25FlashPricing, // same card as 3.5 Flash-Lite, which serves this id
    interfaces: IF_25,
    parameterSpecs: [
      // served as gemini-3.5-flash-lite (the response modelVersion), which still accepts thinkingBudget on this id, 0 included (no
      // thoughts); OpenRouter dropped google/gemini-2.5-flash instead of routing it
      { paramId: 'llmVndGeminiThinkingBudget' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1409 }, // gemini-2.5-flash
  },

  // REMOVED MODELS (no longer returned by API as of Nov 20, 2025):
  // - models/gemini-2.5-flash-preview-05-20 (superseded by 09-2025 version)

  // 2.5 Pro-Based: Gemini Computer Use Preview - Released October 7, 2025
  // IMPORTANT: This model requires CLIENT-SIDE browser automation implementation
  // - Big-AGI (web-only) cannot execute Computer Use actions (screenshots, clicks, typing)
  // - Users must implement external client-side code to:
  //   1. Capture screenshots and send to model
  //   2. Receive function_call responses (click_at, type_text_at, etc.)
  //   3. Execute actions in browser and capture new screenshots
  //   4. Handle safety_decision fields (require_confirmation → must prompt user per ToS)
  //   5. Denormalize coordinates from 0-999 grid to actual screen dimensions
  // - Reference implementation: https://github.com/google/computer-use-preview
  // - Docs: https://ai.google.dev/gemini-api/docs/computer-use
  // DEPRECATED: shutdown July 28, 2026 per the deprecations page (-> gemini-3.8-flash); still listed and serving as of 2026-10-21
  {
    id: 'models/gemini-2.5-computer-use-preview-10-2025',
    labelOverride: 'Gemini 2.5 Computer Use Preview 10-2025',
    pubDate: '20251007',
    isPreview: true,
    deprecated: '2026-07-28',
    chatPrice: gemini25ProPricing, // Uses same pricing as 2.5 Pro (pricing page doesn't list separately)
    // NOTE: sweep (2026-06) now shows fn=['auto','roundtrip'] - full function-calling roundtrip, advertise LLM_IF_OAI_Fn
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_GEM_CodeExecution],
    parameterSpecs: [
      { paramId: 'llmVndGeminiThinkingBudget' },
      { paramId: 'llmVndGeminiComputerUse' }, // Sets environment=ENVIRONMENT_BROWSER in Computer Use tool
    ],
    benchmark: undefined, // Computer use model, not benchmarkable on standard tests
    hidden: true, // Hidden: requires external client-side implementation not available in Big-AGI
  },

  // 3.5 Flash-Based: Gemini Robotics-ER 2 Preview - Released July 30, 2026
  // Embodied reasoning: pointing/boxes/trajectories, video moment finding + progress classification, robot orchestration
  // Text output only: coordinates as JSON, e.g. [{"point":[y,x],"label":...}] / box_2d [ymin,xmin,ymax,xmax], ints
  // normalized 0-1000 - never returns annotated images, a client-side overlay renderer would make this shine
  // Verified live 2026-07-31: generateContent works (no phantom), thinkingLevel all 4 levels ('minimal' -> 0 thoughts),
  // emits thoughtSignature, code execution + search grounding both work (code exec = its "zoom in" trick for gauges/small print)
  // URL Context verified independently with successful retrieval, 2026-10-22.
  // NOTE: sibling endpoint gemini-robotics-er-2-streaming-preview is bidiGenerateContent-only (Live API),
  // auto-excluded by the generateContent filter - do not add a def for it
  {
    id: 'models/gemini-robotics-er-2-preview',
    labelOverride: 'Gemini Robotics-ER 2 Preview',
    pubDate: '20260730',
    isPreview: true,
    chatPrice: geminiRoboticsER2Pricing,
    interfaces: IF_30,
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'low', 'medium', 'high'] }, // docs recommend 'medium' for latency/performance balance
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: undefined, // Robotics model, not benchmarkable on standard tests
  },

  // REMOVED: models/gemini-robotics-er-1.6-preview (shutdown August 31, 2026, enforced same-day: unlisted + hard-404 on generateContent; superseded by Robotics-ER 2)
  // REMOVED: models/gemini-robotics-er-1.5-preview (shutdown April 30, 2026; gone from the list API entirely as of 2026-08-13)

  // 2.5 Flash Image
  {
    hidden: true, // superseded by the Nano Banana 2 family
    id: 'models/gemini-2.5-flash-image',
    labelOverride: 'Nano Banana',
    pubDate: '20251002',
    deprecated: '2027-03-15',
    chatPrice: { input: 0.30, output: undefined }, // Per pricing page: $0.30 text/image input, $0.039 per image output, but the text output is not stated
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision],
    parameterSpecs: [{ paramId: 'llmVndGeminiAspectRatio', enumValues: GEM_IMAGE_AR_NO_EXTREMES }],
    benchmark: undefined, // Non-benchmarkable because generates images
  },
  // 2.5 Flash Image Preview - SHUT DOWN January 15, 2026
  // Superseded by 'models/gemini-2.5-flash-image' (stable)

  // REMOVED MODELS (no longer returned by API as of Sept 16, 2025):
  // - models/gemini-2.5-flash-preview-04-17 (superseded by 05-20 version)
  // - models/gemini-2.5-flash-preview-04-17-thinking (Cursor variant, superseded)


  // 3.8 Flash TTS / 3.8 Flash-Lite TTS (Stable) - Released September 22, 2026; Flash-Lite TTS replaces 3.1 Flash TTS Preview
  // Interfaces mirror 3.1 Flash TTS, verified end-to-end on 3.1 only (2026-09-22: audio-only request, no system instruction, PCM -> WAV).
  // Verified live 2026-10-02: systemInstruction 400s ("Developer instruction is not enabled"); non-streaming returns audio/wav
  // (3.1 returns audio/l16 PCM); streamGenerateContent works (audio/l16 chunks) but we keep the NoStream path
  {
    id: 'models/gemini-3.8-flash-tts',
    labelOverride: 'Gemini 3.8 Flash TTS',
    pubDate: '20260922',
    chatPrice: gemini38FlashTTSPricing,
    interfaces: [
      LLM_IF_OAI_Chat, LLM_IF_OAI_Vision,
      LLM_IF_Outputs_Audio, LLM_IF_Outputs_NoText,
      LLM_IF_HOTFIX_StripSys0, // TTS: no system instruction
      LLM_IF_HOTFIX_NoStream, // TTS: no streaming - use generateContent instead
    ],
    benchmark: undefined, // TTS models are not benchmarkable
  },
  {
    id: 'models/gemini-3.8-flash-lite-tts',
    labelOverride: 'Gemini 3.8 Flash-Lite TTS',
    pubDate: '20260922',
    chatPrice: gemini38FlashLiteTTSPricing,
    interfaces: [
      LLM_IF_OAI_Chat, LLM_IF_OAI_Vision,
      LLM_IF_Outputs_Audio, LLM_IF_Outputs_NoText,
      LLM_IF_HOTFIX_StripSys0, // TTS: no system instruction
      LLM_IF_HOTFIX_NoStream, // TTS: no streaming - use generateContent instead
    ],
    benchmark: undefined, // TTS models are not benchmarkable
  },

  // 3.1 Flash TTS Preview - Released April 15, 2026; DEPRECATED: shutdown December 18, 2026 (-> gemini-3.8-flash(-lite)-tts)
  // Cost-efficient, expressive, and steerable text-to-speech model; 400s without a speechConfig voice
  {
    hidden: true, // superseded by gemini-3.8-flash(-lite)-tts
    id: 'models/gemini-3.1-flash-tts-preview',
    labelOverride: 'Gemini 3.1 Flash TTS Preview',
    pubDate: '20260415',
    isPreview: true,
    deprecated: '2026-12-18',
    chatPrice: gemini31FlashTTSPricing,
    interfaces: [
      LLM_IF_OAI_Chat, LLM_IF_OAI_Vision,
      LLM_IF_Outputs_Audio, LLM_IF_Outputs_NoText,
      LLM_IF_HOTFIX_StripSys0, // TTS: no system instruction
      LLM_IF_HOTFIX_NoStream, // TTS: no streaming - use generateContent instead
    ],
    benchmark: undefined, // TTS models are not benchmarkable
  },

  // 2.5 Flash Preview TTS
  {
    hidden: true, // audio outputs are unavailable as of 2025-05-27
    id: 'models/gemini-2.5-flash-preview-tts',
    pubDate: '20250520',
    isPreview: true,
    deprecated: '2026-12-18',
    chatPrice: gemini25FlashPreviewTTSPricing,
    interfaces: [
      LLM_IF_OAI_Chat, LLM_IF_OAI_Vision,
      LLM_IF_Outputs_Audio, LLM_IF_Outputs_NoText,
      LLM_IF_HOTFIX_StripSys0, // TTS: no system instruction
      LLM_IF_HOTFIX_NoStream, // TTS: no streaming - use generateContent instead
    ],
    benchmark: undefined, // TTS models are not benchmarkable
  },

  // REMOVED MODELS - we do not support Native Audio / Live API models:
  // - models/gemini-3.8-live, models/gemini-3.8-live-extended-thinking (Live API, released September 15, 2026)
  // - models/gemini-3.5-live-translate-preview (Live API, real-time translation)
  // - models/gemini-3.1-flash-live-preview (Live API, released March 26, 2026)
  // - models/gemini-robotics-er-2-streaming-preview (bidiGenerateContent only, 400s on generateContent - verified 2026-09-02)
  // - models/gemini-2.5-flash-native-audio-latest / -preview-09-2025 / -preview-12-2025
  // REMOVED MODELS (old dialog models superseded by native audio preview):
  // - models/gemini-2.5-flash-preview-native-audio-dialog
  // - models/gemini-2.5-flash-exp-native-audio-thinking-dialog


  // 2.5 Flash-Lite

  // REMOVED: models/gemini-2.5-flash-lite-preview-09-2025 (shut down March 31, 2026, superseded by gemini-2.5-flash-lite stable and gemini-3.1-flash-lite-preview)

  // 2.5 Flash-Lite - Released July 2025
  {
    hidden: true, // superseded by 3.5 Flash-Lite (GA July 21, 2026); no shutdown date announced (2026-08-06)
    id: 'models/gemini-2.5-flash-lite',
    labelOverride: 'Gemini 2.5 Flash-Lite',
    pubDate: '20250722',
    chatPrice: gemini25FlashLitePricing,
    interfaces: IF_25,
    parameterSpecs: [
      { paramId: 'llmVndGeminiThinkingBudget' },
      { paramId: 'llmVndGeminiGoogleSearch' },
      { paramId: 'llmVndGeminiUrlContext' },
    ],
    benchmark: { cbaElo: 1375 }, // gemini-2.5-flash-lite-preview-06-17-thinking (the preview checkpoint that went GA)
  },

  // REMOVED MODELS (no longer returned by API as of Nov 20, 2025):
  // - models/gemini-2.5-flash-lite-preview-06-17 (superseded by 09-2025 version)


  /// Generation 2.0

  // REMOVED MODELS (no longer returned by API as of Jan 8, 2026):
  // - models/gemini-2.0-pro-exp-02-05 (superseded by 2.5 Pro)
  // - models/gemini-2.0-pro-exp (symlink to above)
  // - models/gemini-2.0-flash-live-001 (shut down December 9, 2025)
  // - models/gemini-2.0-flash-thinking-exp-01-21 (superseded by 2.5 Flash with thinking)
  // - models/gemini-2.0-flash-thinking-exp (symlink to above)
  // - models/gemini-2.0-flash-thinking-exp-1219 (superseded by 2.5 Flash with thinking)
  // - models/gemini-2.0-flash-preview-image-generation (replaced by Nano Banana / Nano Banana Pro)

  // REMOVED: models/gemini-exp-1206 (no longer returned by API as of March 2026)
  // REMOVED: models/gemini-2.0-flash-exp-image-generation (no longer returned by API as of March 2026)

  // REMOVED MODELS (shut down June 1, 2026; gone from the list API entirely as of 2026-08-13, hard-404 on use):
  // - models/gemini-2.0-flash-001 + models/gemini-2.0-flash (symlink)
  // - models/gemini-2.0-flash-lite-001 + models/gemini-2.0-flash-lite (symlink)
  // REMOVED MODELS (no longer returned by API as of Jan 28, 2026):
  // - models/gemini-2.0-flash-lite-preview-02-05 (superseded by stable gemini-2.0-flash-lite)
  // - models/gemini-2.0-flash-lite-preview (symlink to above)


  /// Generation 1.5

  // REMOVED MODELS (no longer returned by API as of Sept 29, 2025):
  // - Gemini 1.5 Flash Models - DEPRECATED September 2025
  //   - models/gemini-1.5-flash-latest
  //   - models/gemini-1.5-flash
  //   - models/gemini-1.5-flash-002
  // - Gemini 1.5 Flash-8B Models - DEPRECATED September 2025
  //   - models/gemini-1.5-flash-8b-latest
  //   - models/gemini-1.5-flash-8b
  //   - models/gemini-1.5-flash-8b-001
  // - Gemini 1.5 Pro Models - DEPRECATED September 2025
  //   - models/gemini-1.5-pro-latest
  //   - models/gemini-1.5-pro
  //   - models/gemini-1.5-pro-002


  /// Generation 1.0

  // REMOVED MODELS (no longer returned by API as of Sept 16, 2025):
  // - models/gemini-1.0-pro-vision-latest (deprecated, confusing naming)
  // - models/gemini-pro-vision (deprecated, was symlink to gemini-1.0-pro-vision)


  /// Other Experimental Models

  // Gemma 4 Models - Released April 2, 2026
  // Unlike Gemma 3 (which rejected both with "Image input modality is not enabled" / "Developer instruction is not enabled"),
  // Gemma 4 accepts image input and systemInstruction - so no StripImages/Sys0ToUsr0 hotfixes.
  // Verified live 2026-08-02 on both models: PNG/JPEG inline_data (single, multiple, and in prior turns) is
  // read correctly and billed as IMAGE prompt tokens; systemInstruction is honored; function calling returns
  // functionCall parts; thinking emits thought parts (thinkingLevel accepts only 'minimal'/'high', 400s on 'low'/'medium').
  // Google Search and code execution work; URL Context 400s ('Url Context as tool is not enabled for this model').
  {
    id: 'models/gemma-4-31b-it',
    pubDate: '20260402',
    isPreview: true,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_GEM_CodeExecution],
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'high'] },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
    ],
    chatPrice: geminiExpFree, // Free tier only according to pricing page
    benchmark: { cbaElo: 1452 }, // gemma-4-31b
  },
  {
    hidden: true, // smaller MoE variant
    id: 'models/gemma-4-26b-a4b-it',
    pubDate: '20260402',
    isPreview: true,
    interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_GEM_CodeExecution],
    parameterSpecs: [
      { paramId: 'llmVndGemEffort', enumValues: ['minimal', 'high'] },
      { paramId: 'llmVndGeminiCodeExecution' },
      { paramId: 'llmVndGeminiGoogleSearch' },
    ],
    chatPrice: geminiExpFree, // Free tier only according to pricing page
    benchmark: { cbaElo: 1437 }, // gemma-4-26b-a4b
  },

  // REMOVED MODELS (no longer returned by API as of June 2026):
  // - models/gemma-3n-e4b-it (Gemma 3n, superseded by Gemma 4)
  // - models/gemma-3n-e2b-it (Gemma 3n smaller variant)
  // - models/gemma-3-27b-it (Gemma 3, superseded by Gemma 4)
  // - models/gemma-3-12b-it (Gemma 3)
  // - models/gemma-3-4b-it (Gemma 3)
  // - models/gemma-3-1b-it (Gemma 3)

  // REMOVED MODELS (no longer returned by API as of Jan 8, 2026):
  // - models/learnlm-2.0-flash-experimental (LearnLM experimental model)


  /// Media Generation Models - NOTE: THESE ARE FILTERED OUT (!) - but here anyway for reference

  // LISTED BUT FILTERED (as of 2026-11-17, no generateContent chat path or name-filtered):
  // - models/lyria-3.5, models/lyria-3-{clip,pro}-preview (music generation - DOES expose generateContent, dropped by the 'Lyria' name filter)
  // - models/gemini-embedding-{001,2,2-preview} (embedContent only)
  // - models/gemini-decision-1 (createDecision only - the Decisions API, zero output tokens)
  // REMOVED: models/veo-3.1-{generate,fast-generate,lite-generate}-preview (shut down October 22, 2026 -> gemini-omni-1.2-flash)

  // REMOVED MODELS (no longer returned by API as of Nov 20, 2025):
  // - models/imagen-3.0-generate-002 (Imagen 3 image generation - replaced by Nano Banana models)
  // - models/veo-2.0-generate-001
  // REMOVED: models/imagen-4.0-{generate,ultra-generate,fast-generate}-001 (shut down August 17, 2026 -> gemini-3.1-flash-image)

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
  // const isSupported = !filterUnallowedInterfaces.some(iface => geminiModel.supportedGenerationMethods.includes(iface));
  const isChatSupported = (geminiModel.supportedGenerationMethods ?? []).some(iface => geminiChatInterfaces.includes(iface));
  const isWhatItSaysItIs = !filterLyingModelNames.includes(geminiModel.name);
  const isReachable = !filterNotFoundModelNames.includes(geminiModel.name); // drop API-listed but 404-on-use models
  return isAllowed && isChatSupported && isWhatItSaysItIs && isReachable;
}


const _sortOderIdPrefix: string[] = [
  // Gemini 4 family above everything (both id dialects)
  'models/gemini-4-carbon',
  'models/gemini-4-argon',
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
  'models/gemini-3.1-flash-preview',
  'models/gemini-3.1-flash-lite',
  'models/gemini-3.1-flash-lite-preview',
  'models/gemini-3.1-flash-tts-preview',
  'models/gemini-3.1-',
  'models/gemini-3.1',
  'models/gemini-3-pro-preview',
  'models/gemini-3-pro-image',
  'models/gemini-3-pro-image-preview',
  'models/nano-banana-pro-preview',
  'models/gemini-3-flash-preview',
  'models/gemini-3-pro',
  'models/gemini-3-',

  'models/gemini-exp',

  'models/gemini-2.5-pro',
  'models/gemini-2.5-pro-exp',
  'models/gemini-2.5-pro-preview',
  'models/gemini-2.5-pro-',
  'models/gemini-2.5-pro-preview-tts',

  'models/antigravity-',

  'models/deep-research-max-preview',
  'models/deep-research-preview',
  'models/deep-research-pro-preview',

  'models/gemini-2.5-flash-preview-09',
  'models/gemini-2.5-flash',
  'models/gemini-2.5-flash-image',
  'models/gemini-2.5-flash-image-preview',
  'models/gemini-2.5-flash-preview',
  'models/gemini-2.5-flash-',
  'models/gemini-2.5-flash-preview-tts',

  'models/gemini-2.5-flash-lite-preview-09-2025',
  'models/gemini-2.5-flash-lite-preview-',
  'models/gemini-2.5-flash-lite',
  'models/gemini-2.5-flash-lite-',

  'models/gemini-robotics',

  'models/gemini-2.0-pro',
  'models/gemini-2.0-pro-',
  'models/gemini-exp-1206',
  'models/gemini-2.0-flash-exp-image-generation',
  'models/gemini-2.0-flash-preview-', // -image-generation
  'models/gemini-2.0-flash-thinking-exp-01-21',
  'models/gemini-2.0-flash-thinking',
  'models/gemini-2.0-flash-live',
  'models/gemini-2.0-flash-lite',
  'models/gemini-2.0-flash-0',
  'models/gemini-1.5-pro',
  'models/gemini-1.5-flash',
  'models/gemini-1.5-flash-8b',
  'models/gemini-1.0-pro',
  'models/gemini-pro',
  'models/gemma-4-',
  'models/gemma-3n-',
  'models/gemma-3-27b',
  'models/gemma-3-12b',
  'models/gemma-3-4b',
  'models/gemma',
  'models/learnlm',
  'models/imagen',
  'models/veo',
] as const;

export function geminiSortModels(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  // links to the bottom
  const aIsLink = a.label.startsWith('🔗');
  const bIsLink = b.label.startsWith('🔗');
  if (aIsLink && !bIsLink) return 1;
  if (!aIsLink && bIsLink) return -1;

  // hidden to the bottom, then names descending
  // if (a.hidden && !b.hidden) return 1;
  // if (!a.hidden && b.hidden) return -1;

  // models beginning with 'gemini-' to the top
  // const aGemini = a.label.startsWith('Gemini');
  // const bGemini = b.label.startsWith('Gemini');
  // if (aGemini && !bGemini) return -1;
  // if (!aGemini && bGemini) return 1;

  // exact match first ...
  const aExactIdx = _sortOderIdPrefix.findIndex(p => a.id === p); // exact match first
  const bExactIdx = _sortOderIdPrefix.findIndex(p => b.id === p); // exact match first
  const aLastIdx = _sortOderIdPrefix.findLastIndex(p => a.id.startsWith(p)); // exact or family match
  const bLastIdx = _sortOderIdPrefix.findLastIndex(p => b.id.startsWith(p));
  const aSortIdx = aExactIdx >= 0 ? aExactIdx : aLastIdx; // use exact match first, then family match
  const bSortIdx = bExactIdx >= 0 ? bExactIdx : bLastIdx; // use exact match first, then family match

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

  // if (DEV_DEBUG_GEMINI_MODELS)
  //   console.log('geminiModelToModelDescription', geminiModel);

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

  // _delete logic removed - models are now physically removed from the list
  // if (knownModel?._delete)
  //   return null;

  // handle symlinks
  let label = knownModel?.symLink
    ? `🔗 ${knownModel?.labelOverride || displayName} -> ${knownModel.symLink}`
    : knownModel?.labelOverride || displayName;

  // no '[?]' marker (evaluated 2026-08-14): API-characterized (supportedGenerationMethods + real ctx) - see llmsLabelUncurated
  // if (!knownModel)
  //   label = llmsLabelUncurated(label);

  // FIX: the Gemini 1114 model now returns 1121 as the version.. highlight the issue
  // if (geminiModel.name.endsWith('1114') && label.endsWith('1121'))
  //   label += ' (really: 1114)';

  // handle hidden models
  const hidden = knownModel?.hidden || !!knownModel?.symLink || !hasChatInterfaces;

  // context window
  const { inputTokenLimit, outputTokenLimit } = geminiModel;
  const contextWindow = knownModel?.contextWindow ?? inputTokenLimit + outputTokenLimit;

  // description - the listing's sampling defaults are shown, not sent: they are what the API applies when a request names none
  // (Google deprecated the temperature/top_p/top_k sampling params on 2026-07-21, API changelog; they are still accepted)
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
    // created: ...
    // updated: ...
    pubDate: knownModel?.pubDate ?? formatPubDate(), // 0-day fallback; the editorial entry is the source of truth; today's date is a placeholder until editorial catches up
    description: descriptionLong,
    contextWindow: contextWindow,
    maxCompletionTokens: outputTokenLimit,
    interfaces,
    parameterSpecs: knownModel?.parameterSpecs,
    // rateLimits: isGeminiPro ? { reqPerMinute: 60 } : undefined,
    benchmark: knownModel?.benchmark,
    chatPrice: knownModel?.chatPrice,
    hidden,
    // deprecated: knownModel?.deprecated,
  };
}


const _hardcodedGeminiVariants: ModelVariantMap = {

  // The Gemini 2.5 Pro Preview model does not have a non-thinking variant,
  // so we cannot add it here.

  // Adding non-thinking variant for the newest Gemini 2.5 Flash Preview 05-20 model
  // 'models/gemini-2.5-flash-preview-05-20': [{
  //   idVariant: 'non-thinking',
  //   label: 'Gemini 2.5 Flash Preview (Non-thinking, 05-20)',
  //   chatPrice: gemini25FlashPricing,
  //   interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, /*LLM_IF_OAI_Reasoning,*/ LLM_IF_GEM_CodeExecution],
  //   parameterSpecs: [{
  //     paramId: 'llmVndGeminiThinkingBudget',
  //     hidden: true,
  //     initialValue: 0, // non-thinking: we fix the thinking budget to 0
  //   }],
  //   hidden: true,
  // }],

  // Changes to the thinking variant (same model ID) for the Gemini 2.5 Flash Preview model
  // 'models/gemini-2.5-flash-preview-04-17': [{
  //   idVariant: 'non-thinking',
  //   label: 'Gemini 2.5 Flash Preview (Non-thinking, 04-17)',
  //   chatPrice: gemini25FlashPricing,
  //   interfaces: [LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, /*LLM_IF_OAI_Reasoning,*/ LLM_IF_GEM_CodeExecution],
  //   parameterSpecs: [{
  //     paramId: 'llmVndGeminiThinkingBudget',
  //     hidden: true,
  //     initialValue: 0, // non-thinking: we fix the thinking budget to 0
  //   }],
  //   hidden: true,
  // }],

};

export function geminiModelsAddVariants(models: ModelDescriptionSchema[]): ModelDescriptionSchema[] {
  return models.reduce(createVariantInjector(_hardcodedGeminiVariants, 'after'), [] as ModelDescriptionSchema[]);
}


// -- Gemini-through-OpenRouter Vendor Lookup --

const _ORT_GEM_IF_ALLOWLIST: ReadonlySet<string> = new Set([
  LLM_IF_OAI_Chat, LLM_IF_OAI_Vision, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning,
  LLM_IF_Outputs_Image, // let image generation happen through OR (works also with the params below) - NOTE: for the few models that don't have image config params and so it's not added to those
  LLM_IF_HOTFIX_StripImages, LLM_IF_HOTFIX_Sys0ToUsr0, LLM_IF_NoTemperature, // client-side fixes: let per-model quirks (e.g. Omni's Sys0ToUsr0) survive the lookup - no longer needed by Gemma, which is fully multimodal since Gemma 4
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

  // match: OR 'gemini-2.5-pro' → native 'models/gemini-2.5-pro' (exact or prefix match)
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
