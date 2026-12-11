/**
 * OpenAI-compatible/friendly TTS Synthesizer
 *
 * The Realtime model on OpenAI itself goes over the Realtime API: one WebSocket per call, the key in the subprotocol (the
 * only auth a standard WebSocket, in the browser or on the edge, can send), an out-of-band response on an audio-only
 * session told to read aloud, 24kHz PCM wrapped into one WAV. One response reads ~1.5K chars faithfully, longer ones can
 * stop early while the transcript events still claim the full text: callers keep to the client's 500-char chunks.
 * Every other model, and every compatible host, uses POST /v1/audio/speech.
 */

import * as z from 'zod/v4';

import { OPENAI_API_PATHS } from '~/modules/llms/server/openai/openai.access'; // server-side import
import { createWAVFromPCM } from '~/modules/aix/server/dispatch/chatGenerate/parsers/gemini.audioutils';
import { llmsApiUrl, llmsIsNativeOpenAIHost } from '~/modules/llms/shared/llm.isomorphic';
import { env } from '~/server/env.server';
import { fetchJsonOrTRPCThrow, fetchResponseOrTRPCThrow } from '~/server/trpc/trpc.router.fetchers';

import { combine_Uint8Arrays_To_Uint8Array, convert_Base64_To_UInt8Array, convert_UInt8Array_To_Base64 } from '~/common/util/blobUtils';
import { modelPickOrAuto } from '~/common/util/modelPickUtils';

import type { SpeexSpeechParticle, SpeexWire_Access_OpenAI, SpeexWire_ListVoices_Output, SpeexWire_Voice } from './rpc.wiretypes';
import type { SynthesizeBackendFn } from './synthesize.core';
import { SPEEX_DEBUG, SPEEX_DEFAULTS, SPEEX_MODELS, SPEEX_OPENAI_REALTIME_MODEL } from '../../speex.config';
import { returnAudioWholeOrThrow, streamAudioChunksOrThrow } from './rpc.streaming';


// configuration
const SAFETY_TEXT_LENGTH = 40000; // fallback safety net (user limit applied in speex.client.ts)
const MIN_CHUNK_SIZE = 4096; // bytes

// Realtime API
const REALTIME_VOICES = ['alloy', 'ash', 'ballad', 'cedar', 'coral', 'echo', 'marin', 'sage', 'shimmer', 'verse']; // its 400 lists them: no fable, nova, onyx
const REALTIME_SPEED_RANGE = [0.25, 1.5] as const; // session.audio.output.speed: 400 above 1.5
const REALTIME_PCM_RATE = 24000; // audio/pcm: 16-bit mono
const REALTIME_TTS_INSTRUCTIONS = 'You are a text-to-speech engine. Read the user message aloud exactly as written, word for word, in its language. Do not answer, translate, comment, or add anything.';


// OpenAI TTS API: POST /v1/audio/speech
interface OpenAIWire_TTS_Request {
  input: string;
  model: string;          // required: 'tts-1', 'tts-1-hd', 'gpt-4o-mini-tts'
  voice: string;          // required: 'alloy', 'echo', 'fable', etc.
  response_format?: 'mp3' | 'opus' | 'aac' | 'flac' | 'wav' | 'pcm';
  speed?: number;         // 0.25-4.0
  instructions?: string;  // voice instructions
}

// LocalAI TTS API: POST /v1/audio/speech
interface LocalAIWire_TTS_Request {
  input: string;
  model?: string;         // optional: e.g., 'kokoro'
  backend?: string;       // optional: 'coqui', 'bark', 'piper', 'transformers-musicgen', 'vall-e-x'
  language?: string;      // optional: for multilingual models
  response_format?: 'mp3' | 'opus' | 'aac' | 'flac' | 'wav' | 'pcm'; // defaults to 'wav', 'mp3' also seem to work well, with kokoro at least
}

interface LocalAIWire_ListModels_Response {
  object: 'list';
  data: Array<{ id: string; object: 'model' }>;
}


/**
 * Synthesize speech using OpenAI-compatible/similar TTS API.
 */
export const synthesizeOpenAIProtocol: SynthesizeBackendFn<SpeexWire_Access_OpenAI> = async function* (params) {

  const { access, text: inputText, voice, streaming, signal } = params;

  // safety check: trim text that's too long
  let text = inputText;
  if (text.length > SAFETY_TEXT_LENGTH)
    text = text.slice(0, SAFETY_TEXT_LENGTH);


  // OpenAI itself on the Realtime model: Realtime API - decided on the resolved host, so a server env host pointing at a proxy keeps the speech route
  const { host, apiKey } = _resolveAccess(access);
  if (access.dialect === 'openai' && voice.dialect === 'openai' && llmsIsNativeOpenAIHost(host)
    && (modelPickOrAuto(voice.ttsModel, SPEEX_MODELS.openai) ?? SPEEX_DEFAULTS.OPENAI_MODEL) === SPEEX_OPENAI_REALTIME_MODEL)
    return yield* _synthesizeOpenAIRealtime(host, apiKey, access.apiOrgId, text, voice, signal);

  // request.headers
  const url = llmsApiUrl(host, OPENAI_API_PATHS.audioSpeech);
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(!apiKey ? {} : { 'Authorization': `Bearer ${apiKey}` }),
    ...(!access.apiOrgId ? {} : { 'OpenAI-Organization': access.apiOrgId }),
  };

  // request.body
  let body: OpenAIWire_TTS_Request | LocalAIWire_TTS_Request;
  switch (access.dialect) {
    case 'localai':
      if (voice.dialect !== 'localai') throw new Error('Voice dialect mismatch for LocalAI access');
      body = {
        input: text,
        ...(voice.ttsBackend ? { backend: voice.ttsBackend } : {}),
        ...(voice.ttsModel ? { model: voice.ttsModel } : {}),
        ...(voice.ttsLanguage ? { language: voice.ttsLanguage } : {}),
        response_format: 'mp3', // MP3 for MediaSource compatibility
        // response_format: streaming ? 'wav' : 'mp3',
      } satisfies LocalAIWire_TTS_Request;
      break;

    case 'openai':
      if (voice.dialect !== 'openai') throw new Error('Voice dialect mismatch for OpenAI access');
      body = {
        input: text,
        model: voice.ttsModel && voice.ttsModel !== SPEEX_OPENAI_REALTIME_MODEL ? voice.ttsModel : 'gpt-4o-mini-tts', // the classic names, also on compatible hosts after OpenAI drops them
        voice: voice.ttsVoiceId || SPEEX_DEFAULTS.OPENAI_VOICE,
        ...(voice.ttsSpeed !== undefined ? { speed: voice.ttsSpeed } : {}),
        ...(voice.ttsInstruction ? { instructions: voice.ttsInstruction } : {}),
        response_format: 'mp3', // MP3 for MediaSource compatibility
        // response_format: streaming ? 'wav' : 'mp3',
      } satisfies OpenAIWire_TTS_Request;
      break;
  }

  // connect
  const dialectName = access.dialect === 'localai' ? 'LocalAI' : 'OpenAI';
  let response: Response;
  try {
    if (SPEEX_DEBUG) console.log(`[Speex][OpenAI] POST (stream=${streaming})`, { url, headers, body });
    response = await fetchResponseOrTRPCThrow({
      url,
      method: 'POST',
      headers,
      body,
      signal,
      name: dialectName,
      ...(!!access.apiHost && { redirect: 'error' as const }),
    });
  } catch (error: any) {
    yield { t: 'error', e: `${dialectName} TTS fetch failed: ${error.message || 'Unknown error'}` };
    return;
  }

  // Stream or return whole audio
  try {
    yield* streaming
      ? streamAudioChunksOrThrow(response, MIN_CHUNK_SIZE, text.length)
      : returnAudioWholeOrThrow(response, text.length);
  } catch (error: any) {
    yield { t: 'error', e: `${dialectName} audio error: ${error.message || 'Unknown error'}` };
  }
};


//
// OpenAI - Realtime API
//

// server events - only the fields we read
const RealtimeServerEvent_schema = z.object({
  type: z.string(),
  delta: z.string().optional(), // response.output_audio.delta: base64 PCM
  response: z.object({
    status: z.string().optional(), // response.done: completed | incomplete | failed | cancelled
    status_details: z.object({
      reason: z.string().optional(),
      error: z.object({ message: z.string().optional() }).optional(),
    }).nullish(),
  }).optional(),
  error: z.object({ message: z.string().optional() }).optional(), // error
});

async function* _synthesizeOpenAIRealtime(host: string, apiKey: string, orgId: string | undefined, text: string, voice: SpeexWire_Voice, signal?: AbortSignal): AsyncGenerator<SpeexSpeechParticle> {
  const model = SPEEX_OPENAI_REALTIME_MODEL;
  if (voice.dialect !== 'openai') throw new Error('Voice dialect mismatch for OpenAI access');
  if (!apiKey) return yield { t: 'error', e: 'OpenAI TTS: missing API key' };

  // a voice the Realtime API lacks (fable, nova, onyx) is the default; speed is clamped to its range
  const voiceId = REALTIME_VOICES.find(v => v === voice.ttsVoiceId) ?? SPEEX_DEFAULTS.OPENAI_VOICE;
  const speed = voice.ttsSpeed === undefined ? undefined : Math.min(Math.max(voice.ttsSpeed, REALTIME_SPEED_RANGE[0]), REALTIME_SPEED_RANGE[1]);

  const url = `${llmsApiUrl(host, OPENAI_API_PATHS.realtime).replace(/^http/, 'ws')}?model=${encodeURIComponent(model)}`;
  const protocols = ['realtime', `openai-insecure-api-key.${apiKey}`, ...(orgId ? [`openai-organization.${orgId}`] : [])];
  const events = [
    {
      type: 'session.update',
      session: {
        type: 'realtime',
        output_modalities: ['audio'],
        instructions: REALTIME_TTS_INSTRUCTIONS + (voice.ttsInstruction ? `\nVoice style: ${voice.ttsInstruction}` : ''),
        audio: { output: { voice: voiceId, format: { type: 'audio/pcm', rate: REALTIME_PCM_RATE }, ...(speed !== undefined && { speed }) } },
      },
    },
    // out-of-band: nothing accumulates in the conversation
    { type: 'response.create', response: { conversation: 'none', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }] } },
  ];

  let pcmChunks: Uint8Array[];
  try {
    if (SPEEX_DEBUG) console.log(`[Speex][OpenAI] Realtime ${model}`, { voiceId, speed });
    pcmChunks = await _realtimeCollectAudio(url, protocols, events, signal);
  } catch (error: any) {
    return yield { t: 'error', e: `OpenAI TTS error: ${error.message || 'Unknown error'}` };
  }

  const pcm = combine_Uint8Arrays_To_Uint8Array(pcmChunks);
  if (!pcm.length) return yield { t: 'error', e: 'OpenAI TTS error: no audio returned' };
  const wav = createWAVFromPCM(pcm, { channels: 1, sampleRate: REALTIME_PCM_RATE, bitsPerSample: 16 });
  yield { t: 'audio', chunk: false, base64: convert_UInt8Array_To_Base64(wav, 'speex.openai.realtime'), contentType: 'audio/wav' };
  yield { t: 'done', chars: text.length, audioBytes: wav.length, durationMs: Math.round(pcm.length / (REALTIME_PCM_RATE * 2 / 1000)) };
}

/** Opens the socket, sends the events, collects the PCM deltas until the response is done. Upstream errors arrive as 'error' events after open. */
function _realtimeCollectAudio(url: string, protocols: string[], events: object[], signal?: AbortSignal): Promise<Uint8Array[]> {
  return new Promise((resolve, reject) => {
    const pcmChunks: Uint8Array[] = [];
    const ws = new WebSocket(url, protocols);

    const settle = (error?: Error) => {
      signal?.removeEventListener('abort', onAbort);
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      ws.close();
      if (error) reject(error);
      else resolve(pcmChunks);
    };
    const onAbort = () => settle(new Error('aborted'));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort);

    ws.onopen = () => events.forEach(event => ws.send(JSON.stringify(event)));
    ws.onmessage = ({ data }) => {
      const event = typeof data === 'string' ? RealtimeServerEvent_schema.safeParse(JSON.parse(data)) : null;
      if (!event?.success) return;
      const { type, delta, response, error } = event.data;
      if (type === 'response.output_audio.delta' && delta)
        pcmChunks.push(convert_Base64_To_UInt8Array(delta, 'speex.openai.realtime'));
      else if (type === 'response.done') {
        if (response?.status === 'completed') return settle();
        const details = [response?.status_details?.reason, response?.status_details?.error?.message].filter(Boolean).join(': ');
        settle(new Error(`response ${response?.status || 'not completed'}${details ? ` (${details})` : ''}`));
      } else if (type === 'error')
        settle(new Error(error?.message || 'upstream error'));
    };
    ws.onerror = () => settle(new Error('connection failed'));
    ws.onclose = ({ code, reason }) => settle(new Error(`connection closed (${code}${reason ? `: ${reason}` : ''})`));
  });
}


//
// List Voices - OpenAI (hardcoded)
//

export function listVoicesOpenAI(): SpeexWire_ListVoices_Output['voices'] {
  // Valid voices per OpenAI API: alloy, ash, coral, echo, fable, onyx, nova, sage, shimmer
  return [
    { id: 'alloy', name: 'Alloy', description: 'Neutral and balanced' },
    { id: 'ash', name: 'Ash', description: 'Warm and engaging' },
    { id: 'coral', name: 'Coral', description: 'Warm and friendly' },
    { id: 'echo', name: 'Echo', description: 'Clear and resonant' },
    { id: 'fable', name: 'Fable', description: 'Expressive and dynamic' },
    { id: 'onyx', name: 'Onyx', description: 'Deep and authoritative' },
    { id: 'nova', name: 'Nova', description: 'Friendly and upbeat' },
    { id: 'sage', name: 'Sage', description: 'Calm and wise' },
    { id: 'shimmer', name: 'Shimmer', description: 'Clear and bright' },
  ];
}


//
// List Voices - LocalAI
//

export async function listVoicesLocalAIOrThrow(access: SpeexWire_Access_OpenAI): Promise<SpeexWire_ListVoices_Output> {
  if (access.dialect !== 'localai')
    throw new Error('listVoicesLocalAI requires localai dialect');

  const { host: localAIHost, apiKey } = _resolveAccess(access);
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(!apiKey ? {} : { 'Authorization': `Bearer ${apiKey}` }),
  };

  let modelsResponse: LocalAIWire_ListModels_Response;
  try {
    modelsResponse = await fetchJsonOrTRPCThrow<LocalAIWire_ListModels_Response>({
      url: llmsApiUrl(localAIHost, OPENAI_API_PATHS.models),
      headers,
      name: 'LocalAI',
      ...(!!access.apiHost && { redirect: 'error' as const }),
    });
  } catch (error: any) {
    // ok to be user visible
    console.warn('[DEV] Speex: listVoicesLocalAI: Failed to fetch models:', error.message);
    throw error;
  }

  // Filter to known TTS models to provide a better start
  const KNOWN_TTS_MODELS: Record<string, { name: string; description: string }> = {
    'kokoro': { name: 'Kokoro', description: 'High-quality neural TTS' },
    'bark': { name: 'Bark', description: 'Text-to-audio by Suno AI' },
    'piper': { name: 'Piper', description: 'Fast local TTS' },
    'coqui': { name: 'Coqui', description: 'Coqui TTS engine' },
    'vall-e-x': { name: 'VALL-E X', description: 'Zero-shot voice cloning' },
    'tts-1': { name: 'TTS-1', description: 'OpenAI-compatible TTS' },
    'tts-1-hd': { name: 'TTS-1 HD', description: 'High-definition TTS' },
  };
  const ttsModels = modelsResponse.data.filter(model => model.id in KNOWN_TTS_MODELS);

  return {
    voices: ttsModels.map(model => ({
      id: model.id,
      name: KNOWN_TTS_MODELS[model.id].name,
      description: KNOWN_TTS_MODELS[model.id].description,
    })),
  };
}


// Helpers

function _resolveAccess(access: Readonly<SpeexWire_Access_OpenAI>): { host: string; apiKey: string } {

  // determine host - OpenAI with no client host: the server's endpoint (env host, else the default), as chat does
  const isOpenAI = access.dialect === 'openai';
  let host = isOpenAI
    ? (access.apiHost || env.OPENAI_API_HOST || 'https://api.openai.com').trim()
    : (access.apiHost || '').trim();
  if (!host) throw new Error('LocalAI requires a host URL');
  if (!host.startsWith('http')) {
    // noinspection HttpUrlsUsage
    host = isOpenAI ? `https://${host}` : `http://${host}`; // LocalAI is often local, default to http
  }
  if (host.endsWith('/'))
    host = host.slice(0, -1);

  // OpenAI on the server's endpoint: fall back to the server-side env key (as chat/T2I do); never forwarded to a client-set host
  const apiKey = access.apiKey || ((isOpenAI && !access.apiHost) ? env.OPENAI_API_KEY : '') || '';

  return { host, apiKey };
}
