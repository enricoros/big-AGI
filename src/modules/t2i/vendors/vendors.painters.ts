import { OPENROUTER_IMAGE_MODELS } from './openrouter/openrouter.models';


/**
 * Whether a message generator name is a T2I painter, i.e. the message was image-generated.
 * Painter names are produced by the vendors' generatorName() - this is the single
 * place that recognizes them (e.g. for the message avatar), so adding a vendor
 * does not require touching the message rendering code.
 *
 * A leaf on purpose: message rendering imports it, and must not pull in the vendors and their stores.
 */
export function t2iIsPainterName(generatorName: string | undefined): boolean {
  if (!generatorName) return false;
  return generatorName.startsWith('GPT Image')
    || generatorName.startsWith('DALL·E') // retired painter, still in message history
    || generatorName === 'LocalAI'
    || generatorName === 'Prodia' // legacy painter
    || generatorName === 'Gemini 2.5 Flash Image (Nano Banana)' // retired OpenRouter painter, still in message history
    || generatorName.startsWith('Nano Banana') // Gemini painters are the model labels
    || generatorName.startsWith('ImagineArt ') // ImagineArt painters are the model labels
    || OPENROUTER_IMAGE_MODELS.some(m => m.label === generatorName); // OpenRouter painters are the model labels
}
