import * as z from 'zod/v4';

import { GeminiWire_API_Generate_Content } from '~/modules/aix/server/dispatch/wiretypes/gemini.wiretypes';
import { OpenAIWire_API_Images_Generations } from '~/modules/aix/server/dispatch/wiretypes/openai.wiretypes';
import { geminiAccessSchema } from '~/modules/llms/server/gemini/gemini.access';
import { openAIAccessSchema } from '~/modules/llms/server/openai/openai.access';
import { imagineArtAccessSchema } from '~/modules/llms/server/imagineart/imagineart.access';
import { IMAGINEART_ASPECT_RATIOS } from '../vendors/imagineart/imagineart.models';

import { T2I_CONTEXT_NAMES } from '../t2i.types';


export type T2IWire_ImageGenerate_Input = z.infer<typeof T2IWire.ImageGenerate_input_schema>;
export type T2IWire_ImageGenerate_OpenAI = z.infer<typeof T2IWire.ImageGenerateOpenAI_schema>;
export type T2IWire_ImageGenerate_LocalAI = z.infer<typeof T2IWire.ImageGenerateLocalAI_schema>;
export type T2IWire_ImageGenerate_OpenRouter = z.infer<typeof T2IWire.ImageGenerateOpenRouter_schema>;
export type T2IWire_ImageGenerate_Gemini = z.infer<typeof T2IWire.ImageGenerateGemini_schema>;
export type T2IWire_ImageGenerate_ImagineArt = z.infer<typeof T2IWire.ImageGenerateImagineArt_schema>;


/**
 * Wire protocol of one image generation request, the same on the server route and in the browser.
 * `api` names the vendor API shape; `access` is the AI service access of that vendor, reused as is.
 */
export namespace T2IWire {

  // reference images: a copy of AixWire_Parts.InlineImagePart_schema, kept separate to avoid circular imports in the build
  const InlineImage_schema = z.object({
    pt: z.literal('inline_image'),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    base64: z.string(),
  });

  /** OpenAI images API, GPT Image family (OpenAI, Azure): generations, or edits with reference images */
  export const ImageGenerateOpenAI_schema = z.object({
    api: z.literal('openai'),
    access: openAIAccessSchema,
    // the GPT Image family shares one parameter surface - sync with OpenAIWire_API_Images_Generations.Request_schema
    generationConfig: z.object({
      model: OpenAIWire_API_Images_Generations.GptImageModels_schema,
      prompt: z.string().max(32000),
      count: z.number().min(1).max(10),
      size: z.enum(['1024x1024', '1536x1024', '1024x1536']),
      quality: z.enum(['max', 'xhigh', 'high', 'medium', 'low']).optional(), // 'max'/'xhigh': gpt-image-2.5 and 2.6 only - the client clamps
      background: z.enum(['auto', 'transparent', 'opaque']).optional(),
      output_format: z.enum(['png', 'jpeg', 'webp']).optional(),
      output_compression: z.number().min(0).max(100).int().optional(),
      moderation: z.enum(['low', 'auto']).optional(),
      user: z.string().optional(),
    }),
    editConfig: z.object({
      inputImages: z.array(InlineImage_schema),
      maskImage: InlineImage_schema.optional(),
    }).optional(),
    t2iContextName: z.enum(T2I_CONTEXT_NAMES),
  });

  /** LocalAI: the OpenAI images endpoint serving stable diffusion models, generations only */
  export const ImageGenerateLocalAI_schema = z.object({
    api: z.literal('localai'),
    access: openAIAccessSchema,
    generationConfig: z.object({
      model: z.string(),
      prompt: z.string(),
      count: z.number().min(1).max(10),
      size: z.enum(['256x256', '512x512', '1024x1024', '1536x1024', '1024x1536']),
    }),
    t2iContextName: z.enum(T2I_CONTEXT_NAMES),
  });

  /** OpenRouter's own images API: a different path and wire format than OpenAI's */
  export const ImageGenerateOpenRouter_schema = z.object({
    api: z.literal('openrouter'),
    access: openAIAccessSchema,
    generationConfig: z.object({
      model: z.string(),
      prompt: z.string(),
      count: z.number().min(1).max(10),
    }),
    t2iContextName: z.enum(T2I_CONTEXT_NAMES),
  });

  /** Gemini generateContent with image output: one image per call, reference images before the prompt */
  export const ImageGenerateGemini_schema = z.object({
    api: z.literal('gemini'),
    access: geminiAccessSchema,
    generationConfig: z.object({
      model: z.string().regex(/^models\/[a-z0-9.-]+$/, 'invalid Gemini model id'),
      prompt: z.string(),
      aspectRatio: GeminiWire_API_Generate_Content.ImageAspectRatio_enum.optional(),
      imageSize: GeminiWire_API_Generate_Content.ImageSize_enum.optional(),
      background: z.enum(['transparent', 'opaque']).optional(), // Nano Banana 3 only - the client drops it for the others
      task: z.enum(['upscale']).optional(), // Nano Banana 3 only - the one input image, returned at imageSize: no prompt is sent
    }),
    editConfig: z.object({
      inputImages: z.array(InlineImage_schema),
    }).optional(),
    t2iContextName: z.enum(T2I_CONTEXT_NAMES),
  });

  /** ImagineArt: asynchronous generation - submit, poll, download (imageGenerate-imagineart) */
  export const ImageGenerateImagineArt_schema = z.object({
    api: z.literal('imagineart'),
    access: imagineArtAccessSchema,
    generationConfig: z.object({
      model: z.string(),
      prompt: z.string().max(2000),
      aspectRatio: z.enum(IMAGINEART_ASPECT_RATIOS).optional(),
    }),
    t2iContextName: z.enum(T2I_CONTEXT_NAMES),
  });

  export const ImageGenerate_input_schema = z.discriminatedUnion('api', [
    ImageGenerateOpenAI_schema,
    ImageGenerateLocalAI_schema,
    ImageGenerateOpenRouter_schema,
    ImageGenerateGemini_schema,
    ImageGenerateImagineArt_schema,
  ]);

}


// Image generation output

export type T2ICreateImageAsyncStreamOp =
  | { p: '❤' } // heart beat
  | { p: 'state', state: 'started' }
  | { p: 'createImage', image: T2iCreateImageOutput };

export type T2iCreateImageOutput = z.infer<typeof t2iCreateImageOutputSchema>;
const t2iCreateImageOutputSchema = z.object({

  // separate mime and data instead of the data URL 'data:image/png;base64,...'
  mimeType: z.string(),
  base64Data: z.string(),

  // could be the revised prompt, or an alt textual description of the image
  altText: z.string(),

  // metadata
  width: z.number(),
  height: z.number(),

  // costs
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),

  // origin
  generatorName: z.string(),
  parameters: z.record(z.string(), z.any()),
  generatedAt: z.string(),

});
