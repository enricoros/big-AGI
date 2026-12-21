import { LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import { serverCapitalizeFirstLetter } from '~/server/wire';

import type { ModelDescriptionSchema } from '../../llm.server.types';
import { fromManualMapping, type ManualMappings } from '../../models.mappings';


/* <upkeep>
 * sources    github.com/mudler/LocalAI gallery/index.yaml. The served id is an entry's overrides.name when set, upper case
 *            kept, else its lowercase name
 * remove     derive _hideLocalAIModels from the whole index: it hides no entry tagged chat but the embedding models that the
 *            gallery tags as chat ('bert-embeddings', 'qwen3-embedding-*')
 * </upkeep> */


const _knownLocalAIChatModels: ManualMappings = [];
const _knownLocalAIPrice = { input: 'free', output: 'free' } as const;

// non-chat models to hide, as lowercase substrings of the id: ids are user-chosen gallery names
const _hideLocalAIModels = [
  'rerank', // vector search
  'stablediffusion', 'sd-', 'sdxl', 'dreamshaper', 'flux', // text-to-image
  'ltx-', // text-to-video / image-to-video
  'embed', // embedding generators
  'tts', 'kokoro', 'piper-', 'voice-', 'vibevoice', 'omnivoice', 'chatterbox', 'supertonic', 'higgs-audio', // text-to-speech ('voice-' = the piper voice pack + voice-detect-* speaker ID)
  'ace-step', 'acestep', 'stable-audio', // music / sound generation
  'whisper', 'crispasr', 'parakeet', 'canary', 'fastconformer', 'citrinet', 'sortformer', // speech-to-text
  'wav2vec', 'hubert', 'data2vec', 'moss-transcribe', 'glm-asr', // speech-to-text (cont.)
  'audio-cpp', // LocalAI audio backend pack: asr, forced alignment, voice design/conversion
  'demucs', 'vevo2', // source separation, speech-to-speech
  '-vad', // voice activity detection
  'depth-anything', // depth estimation
];

export function localAIModelSortFn(a: ModelDescriptionSchema, b: ModelDescriptionSchema): number {
  // hidden last, else the API's order
  if (a.hidden && !b.hidden) return 1;
  if (!a.hidden && b.hidden) return -1;
  return 0;
}


export function localAIModelToModelDescription(modelId: string): ModelDescriptionSchema {

  const label = modelId
    .replace('.gguf', '')
    .replace('ggml-', '')
    .replace('.bin', '')
    .replaceAll('-', ' ')
    .replace(' Q4_K_M', ' (Q4_K_M)')
    .replace(' F16', ' (F16)')
    .split(' ')
    .map(serverCapitalizeFirstLetter)
    .join(' ');

  const description = `LocalAI model. File: ${modelId}`;

  // guessed from the id
  const interfaces = [LLM_IF_OAI_Chat, LLM_IF_OAI_Fn];
  const lcModelId = modelId.toLowerCase(); // gallery ids keep their upper case ('Qwen3-VL-...-GGUF')
  if (['vision', 'llava', '-vl-', 'minicpm-v'].some(match => lcModelId.includes(match)))
    interfaces.push(LLM_IF_OAI_Vision);
  if (['r1', 'thinking', 'reasoning', 'qwq'].some(match => lcModelId.includes(match)))
    interfaces.push(LLM_IF_OAI_Reasoning);

  return fromManualMapping(_knownLocalAIChatModels, modelId, undefined, undefined, {
    idPrefix: modelId,
    label,
    description,
    contextWindow: null, // not listed
    interfaces,
    chatPrice: _knownLocalAIPrice,
    hidden: _hideLocalAIModels.some(match => lcModelId.includes(match)),
  });
}
