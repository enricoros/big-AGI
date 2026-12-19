import type { DModelParameterValue } from '~/common/stores/llms/llms.parameters';
import type { DModelsServiceId } from '~/common/stores/llms/llms.service.types';


// T2I generation context - which surface is requesting the generation (for logging/analytics)

export const T2I_CONTEXT_NAMES = [
  'persona-icon-generation',  // Persona profile picture generation
  'chat-draw-command', // Draw command in chat
  'draw-app-queue',  // Draw/Imagine app background queue
  'image-regenerate', // Regenerate existing image in message
  'image-task', // An image task on a stored image (T2IImageTask)
  'settings-engine-test', // The engine Test in Settings
] as const;

export type T2iContextName = typeof T2I_CONTEXT_NAMES[number];


// Image generation options

export interface T2iGenerateOptions {
  /** Which surface is requesting the generation (for logging/analytics) */
  t2iContextName: T2iContextName;
  /** When true, optimize for profile picture generation (lower cost, quality, smaller size) */
  agiProfilePic?: true;
  /** Abort signal for cancellation */
  abortSignal?: AbortSignal;
}


// Image tasks: what an engine can do to one stored image, returning a new one. Not a generation: no prompt, no count,
// none of the engine's settings. A vendor lists the tasks it offers for an image, each with its menu label
// (IT2IVendor.imageTasks). `task` is the kind: a new kind makes this a union by it.

export type T2IImageTask = { label: string, task: 'upscale', imageSize: '2K' | '4K' | '8K' };


// --- Data Types for persisted Engine setups ---

// T2I Vendor Types - image vendors, prefixed so a saved id never reads as an AI service (LLM vendor) id

export type DT2IVendorType = 't2i-openai' | 't2i-azure' | 't2i-localai' | 't2i-openrouter' | 't2i-googleai' | 't2i-imagineart';
// REMOVED: 'openai' | 'azure' | 'localai' | 'openrouter' | 'googleai' (store v3) - renamed to the t2i-* ids by the store migration to v4


// T2I Engines - instances of T2I Vendor Types - persisted in store-module-t2i

export type DT2IEngineAny = { [TVt in DT2IVendorType]: DT2IEngine<TVt> }[DT2IVendorType];

export interface DT2IEngine<TVt extends DT2IVendorType> {
  engineId: DT2IEngineId;
  vendorType: TVt;
  label: string;
  isAutoDetected: boolean;
  isAutoLinked: boolean;
  isDeleted: boolean;
  credentials: DT2ICredentials<TVt>;
  profile: DT2IProfile<TVt>;
  // timestamps for sorting and ZYNC sync
  createdAt: number;
  updatedAt: number;
}

export type DT2IEngineId = string; // agiUuidV4('t2i.engine.instance')

// helper for mapping credentials and profile types to the engine type
interface _TypeMap extends Record<DT2IVendorType, { profile: unknown; credentials: unknown }> {
  't2i-openai': { profile: DT2IProfileGPTImage; credentials: DCredentialsLLMSService | DCredentialsApiKey };
  't2i-azure': { profile: DT2IProfileGPTImage; credentials: DCredentialsLLMSService };
  't2i-localai': { profile: DT2IProfileLocalAI; credentials: DCredentialsLLMSService | DCredentialsApiKey };
  't2i-openrouter': { profile: DT2IProfileOpenRouter; credentials: DCredentialsLLMSService | DCredentialsApiKey };
  't2i-googleai': { profile: DT2IProfileGemini; credentials: DCredentialsLLMSService | DCredentialsApiKey };
  't2i-imagineart': { profile: DT2IProfileImagineArt; credentials: DCredentialsApiKey };
}


// Profiles - an engine's image settings, typed by its vendor. Every field is optional: unset is Auto,
// filled in per request from the family's Auto values (its models file), so saved profiles hold only real picks.

export type DT2IProfile<TVt extends DT2IVendorType> = _TypeMap[TVt]['profile'];
// REMOVED (store v3, reset by the store migration to v4) - the profile tag `dialect`: 'dalle' | 'gemini' | 'openrouter', and the fields
// dalleModelId, dalleSizeGI, dalleQualityGI, dalleBackgroundGI, dalleOutputFormatGI, dalleOutputCompressionGI, dalleModerationGI,
// imageModelRef (gemini), imageModelId (openrouter)

/** GPT Image family (OpenAI, Azure) - keep the value types in sync with the image protocol's request schema. */
export interface DT2IProfileGPTImage {
  model?: GPTImageModelId; // a pick its catalog no longer lists resolves as Auto
  size?: GPTImageSize;
  quality?: GPTImageQuality;
  background?: GPTImageBackground;
  outputFormat?: GPTImageOutputFormat;
  outputCompression?: number;
  moderation?: GPTImageModeration;
}

/**
 * Gemini (Nano Banana) - the models are the linked service's image-output LLMs, so the catalog and the per-model
 * aspect ratio / size support come from the Gemini model definitions. Unsupported picks are dropped per request.
 */
export interface DT2IProfileGemini {
  model?: string; // vendor model id (e.g. 'models/gemini-nano-banana-3'); Auto = the service's first image model
  aspectRatio?: GeminiImageAspectRatio; // Auto = the model decides
  imageSize?: GeminiImageSize;           // Auto = the model default (1K)
  background?: GeminiImageBackground;    // Auto = the model decides; 'transparent' returns a PNG with alpha
}

export interface DT2IProfileOpenRouter {
  model?: string; // Auto = the first model in the curated list
}

/** LocalAI - stable diffusion models behind the OpenAI images endpoint. */
/** ImagineArt - its own text-to-image models; the aspect ratios are per model (imagineart.models). */
export interface DT2IProfileImagineArt {
  model?: string; // Auto = the first model in the curated list
  aspectRatio?: string; // Auto = the model default; a ratio the model does not take is dropped per request
}

export interface DT2IProfileLocalAI {
  model?: string; // a model name of the LocalAI server
  size?: LocalAIImageSize;
}

export type GeminiImageAspectRatio = DModelParameterValue<'llmVndGeminiAspectRatio'>;
export type GeminiImageSize = DModelParameterValue<'llmVndGeminiImageSize'>;
export type GeminiImageBackground = 'transparent' | 'opaque'; // an image engine setting only: in chat, the prompt asks for it


// GPT Image family - DALL·E 2/3 left the OpenAI API on 2026-05-12 (Azure and OpenRouter too)

// Shutdowns: gpt-image-1.5, gpt-image-1-mini and chatgpt-image-latest 2026-12-01 on OpenAI; on Azure gpt-image-1.5 2026-12-16, gpt-image-1-mini 2027-04-07
export type GPTImageModelId = 'gpt-image-2.6-flare' | 'gpt-image-2.6-sunburst' | 'gpt-image-2.5-flare' | 'gpt-image-2.5-sunburst' | 'gpt-image-2' | 'gpt-image-1.5' | 'gpt-image-1-mini';

export type GPTImageQuality = 'max' | 'xhigh' | 'high' | 'medium' | 'low'; // 'xhigh' and 'max' are gpt-image-2.5 and 2.6 only
export type GPTImageBackground = 'auto' | 'transparent' | 'opaque';
export type GPTImageOutputFormat = 'png' | 'jpeg' | 'webp';
export type GPTImageModeration = 'auto' | 'low';
export type GPTImageSize = '1024x1024' | '1536x1024' | '1024x1536'; // 'auto' would force w/h inference on the response, so it is not offered

export type LocalAIImageSize = '256x256' | '512x512' | '1024x1024';


// Credentials

export type DT2ICredentials<TVt extends DT2IVendorType> = _TypeMap[TVt]['credentials'];

// own-key engines ('+ Add'): the key stays on the engine, as in DASRxCredentials
export interface DCredentialsApiKey {
  type: 'api-key';
  apiKey: string;
  apiHost?: string;
}

export interface DCredentialsLLMSService {
  type: 'llms-service';
  serviceId: DModelsServiceId;
}

// future: system-provided engines - nothing is stored client-side; any
// authorization is handled server-side
export interface DCredentialsNone {
  type: 'none';
}
