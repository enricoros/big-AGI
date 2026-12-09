import { openRouterErrorMetadataString, safeErrorString } from '~/server/wire';
import { serverSideId } from '~/server/trpc/trpc.nanoid';

import type { AixWire_Particles } from '../../../api/aix.wiretypes';
import { aixIssueCodeShaped } from '../../../../shared/aix.issues';
import type { ChatGenerateParseContext, ChatGenerateParseFunction } from '../chatGenerate.dispatch';
import type { IParticleTransmitter, ParticleDialectIssue } from './IParticleTransmitter';

import { convert_Base64_To_UInt8Array, convert_UInt8Array_To_Base64 } from '~/common/util/blobUtils';

import { OpenAIWire_API_Chat_Completions } from '../../wiretypes/openai.wiretypes';
import { calculateDurationMs, createWAVFromPCM } from './gemini.audioutils';
import { openAITransientErrorToHttpStatus, openAIUpstreamErrorLogLevel } from './openai.error-severity';

import { OperationRetrySignal } from '../chatGenerate.operation-retry';


/**
 * OpenAI Streaming Completions -  Messages Architecture
 *
 * OpenAI uses a chunk-based streaming protocol for its chat completions:
 * 1. Each chunk contains a 'choices' array, typically with a single item.
 * 2. The 'delta' field in each choice contains incremental updates to the message.
 * 3. Text content is streamed as string fragments in delta.content.
 * 4. Tool calls (function calls) are streamed incrementally in delta.tool_calls.
 * 5. There may be a final chunk which may contain a 'finish_reason' - but we won't rely on it.
 *
 * Assumptions:
 * - 'text' parts are incremental
 * - 'functionCall' are streamed incrementally, but follow a scheme.
 *    1. the firs delta chunk contains the the full ID and name of the function, and likley empty arguments.
 *    2. Subsequent delta chunks will only contain incremental text for the arguments.
 * - Begin/End: at any point:
 *    - it's either streaming Text or Tool Calls on each chunk
 *    - and there can be multiple chunks for a single completion (e.g. a text chunk and a tool call 1 chunk)
 *    - the temporal order of the chunks implies the beginning/end of a tool call.
 * - There's no explicit end in this data protocol, but it's handled in the caller with a sse:[DONE] event.
 */
export function createOpenAIChatCompletionsChunkParser(ortFetchCountable = false): ChatGenerateParseFunction {
  const parserCreationTimestamp = Date.now();
  let hasBegun = false;
  let hasWarned = false;
  let timeToFirstEvent: number | undefined;
  let progressiveCitationNumber = 1;
  // let perplexityAlreadyCited = false;
  let processedSearchResultUrls = new Set<string>();
  // NOTE: could compute rate (tok/s) from the first textful event to the last (to ignore the prefill time)

  // [OpenRouter] Provider routing info - extracted from raw JSON before Zod strips it
  let openRouterProviderInfraSent = false;
  // whether the user has been shown any output: from then on a whole-operation retry would wipe it and bill it twice
  let hasStreamedOutput = false;
  // whether the finish's issue (a filter, an error finish) was stated: a streamed finish can repeat
  let stopIssueStated = false;

  // Supporting structure to accumulate the assistant message
  const accumulator: {
    content: string | null;
    tool_calls: {
      id: string;
      type: 'function';
      function: {
        name: string;
        arguments: string | null;
      };
    }[];
    audio: null | {
      id: string | null;
      data: string; // accumulated base64 audio data
      transcript: string;
    };
  } = {
    content: null,
    tool_calls: [],
    audio: null,
  };

  return function(pt: IParticleTransmitter, eventData: string, _eventName?: string, context?: ChatGenerateParseContext) {

    // Time to first event
    if (timeToFirstEvent === undefined)
      timeToFirstEvent = Date.now() - parserCreationTimestamp;

    // Throws on malformed event data
    // ```Can you extend the Zod chunk response object parsing (all optional) to include the missing data? The following is an exampel of the object I received:```
    const chunkData = JSON.parse(eventData); // this is here just for ease of breakpoint, otherwise it could be inlined

    // [OpenAI, 2025-01-13] Keepalive events - skip silently
    // These are sent periodically to keep the connection alive (e.g., {"type":"keepalive","sequence_number":59})
    if (chunkData?.type === 'keepalive')
      return;

    // [OpenRouter/others] transmits upstream errors pre-parsing (object wouldn't be valid); the error ends the read
    if (_forwardOpenRouterDataError(chunkData, pt, hasStreamedOutput ? undefined : context))
      return pt.setDialectEnded('issue-dialect');

    // [OpenAI] Obfuscation message with no data -> skip
    if (!chunkData?.['choices'] && chunkData?.['obfuscation']) {
      // NOTE: these sort of messages have no useful data and would break the parser here
      // console.log('AIX: OpenAI-dispatch: missing-choices chunk skipped', chunkData);
      return;
    }

    // [OpenCode, 2026-07-11] Trailing cost-accounting event (no id/model/choices) - harvest cost/usage, then skip
    if (chunkData?.['x-opencode-type'] === 'inference-cost') {
      const metricsUpdate: AixWire_Particles.CGSelectMetrics = {};
      const nu = chunkData.normalizedUsage;
      if (nu && typeof nu === 'object') {
        if (typeof nu.inputTokens === 'number') metricsUpdate.TIn = nu.inputTokens;
        if (typeof nu.outputTokens === 'number') metricsUpdate.TOut = nu.outputTokens;
        if (typeof nu.reasoningTokens === 'number') metricsUpdate.TOutR = nu.reasoningTokens;
        if (typeof nu.cacheReadTokens === 'number' && nu.cacheReadTokens > 0) metricsUpdate.TCacheRead = nu.cacheReadTokens;
        const cacheWrite = (nu.cacheWrite5mTokens || 0) + (nu.cacheWrite1hTokens || 0);
        if (cacheWrite > 0) metricsUpdate.TCacheWrite = cacheWrite;
      }
      const cost = typeof chunkData.cost === 'string' ? parseFloat(chunkData.cost) : (typeof chunkData.cost === 'number' ? chunkData.cost : undefined);
      if (cost !== undefined && !isNaN(cost))
        metricsUpdate.$cReported = Math.round(cost * 100 * 10000) / 10000;
      if (Object.keys(metricsUpdate).length)
        pt.updateMetrics(metricsUpdate);
      return;
    }

    // [OpenRouter] Extract provider routing info (before Zod parsing strips unknown fields)
    if (!openRouterProviderInfraSent && typeof chunkData?.provider === 'string' && chunkData.provider) {
      openRouterProviderInfraSent = true;
      pt.setProviderInfraLabel(chunkData.provider);
    }

    const json = OpenAIWire_API_Chat_Completions.ChunkResponse_schema.parse(chunkData);

    // -> Model
    if (!hasBegun && json.model) {
      hasBegun = true;
      pt.setModelName(json.model);
    }

    // [OpenAI] an upstream error without a `message` (the ones with it were forwarded above): fails the generation and ends the read
    if (json.error) {
      // FIXME: potential point for throwing OperationRetrySignal
      // return _transmitOrRetryUpstreamError(json.error, pt, hasStreamedOutput ? undefined : context);
      pt.addDialectIssue(_inBandErrorFacts(json.error), openAIUpstreamErrorLogLevel(json.error));
      return pt.setDialectEnded('issue-dialect');
    }

    // [OpenAI] if there's a warning, log it once
    if (json.warning && !hasWarned) {
      hasWarned = true;
      console.log('AIX: OpenAI-dispatch chunk warning:', json.warning);
    }

    // [Azure] we seem to get 'prompt_annotations' or 'prompt_filter_results' objects - which we will ignore to suppress the error
    if (json.id === '' && json.object === '' && json.model === '')
      return;


    // -> Stats (the usage chunk is the streaming terminal signal; timing survives even without token counts)
    if (json.usage) {
      pt.updateMetrics(_fromOpenAIMetrics(json.usage, parserCreationTimestamp, timeToFirstEvent, ortFetchCountable));
      // [OpenAI] Expected correct case: the last object has usage, but an empty choices array
      if (!json.choices.length)
        return;
    }
    // [Groq] -> Stats
    // Note: if still in queue, reset the event stats, until we're out of the queue
    if (json.x_groq?.queue_length)
      timeToFirstEvent = undefined;
    if (json.x_groq?.usage) {
      const { prompt_tokens, completion_tokens, completion_time } = json.x_groq.usage;
      const metricsUpdate: AixWire_Particles.CGSelectMetrics = {
        TIn: prompt_tokens,
        TOut: completion_tokens,
        vTOutInner: (completion_tokens && completion_time) ? Math.round((completion_tokens / completion_time) * 100) / 100 : undefined,
        dtInner: Math.round((completion_time || 0) * 1000),
        dtAll: Date.now() - parserCreationTimestamp,
      };
      if (timeToFirstEvent !== undefined)
        metricsUpdate.dtStart = timeToFirstEvent;
      pt.updateMetrics(metricsUpdate);
    }

    // [OpenAI-compatible relays, 2026-11] an empty chunk, `{"object":"chat.completion.chunk","choices":[]}`: nothing to read
    if (!json.choices.length)
      return;

    // expect: 1 completion, or stop
    if (json.choices.length !== 1)
      throw new Error(`expected 1 completion, got ${json.choices.length}`);


    // [Perplexity] .search_results
    if (json.search_results && Array.isArray(json.search_results)) {

      // Process only new search results
      for (const searchResult of json.search_results) {

        // Incremental processing
        const url = searchResult?.url;
        if (!url || processedSearchResultUrls.has(url))
          continue;
        processedSearchResultUrls.add(url);

        // Append the new citation
        let pubTs: number | undefined;
        if (searchResult.date) {
          const date = new Date(searchResult.date);
          if (!isNaN(date.getTime()))
            pubTs = date.getTime();
        }
        pt.appendUrlCitation(searchResult.title || '', url, progressiveCitationNumber++, undefined, undefined, undefined, pubTs);
      }

    }
    // [Perplexity] .citations (DEPRECATED)
    // if (json.citations && !perplexityAlreadyCited && Array.isArray(json.citations)) {
    //
    //   for (const citationUrl of json.citations)
    //     if (typeof citationUrl === 'string')
    //       pt.appendUrlCitation('', citationUrl, progressiveCitationNumber++, undefined, undefined, undefined);
    //
    //   // Perplexity detection: streaming of full objects, hence we don't re-send the citations at every chunk
    //   if (json.object === 'chat.completion')
    //     perplexityAlreadyCited = true;
    //
    // }


    for (const { index, delta, finish_reason, native_finish_reason } of json.choices) {

      // n=1 -> single Choice only
      if (index !== 0 && index !== undefined /* [OpenRouter->Gemini] */)
        throw new Error(`expected completion index 0, got ${index}`);

      // handle missing content
      if (!delta)
        throw new Error(`server response missing content (finish_reason: ${finish_reason})`);

      // any non-empty delta field besides the role is output (text, reasoning, tool calls, audio, images, ..)
      if (!hasStreamedOutput && Object.entries(delta).some(([key, value]) => key !== 'role' && value !== null && value !== '' && !(Array.isArray(value) && !value.length)))
        hasStreamedOutput = true;

      // An empty text or reasoning delta carries no bytes and sends no particle. Vendors send them anywhere: between a
      // tool call and its argument chunks (Alibaba qwen, Baseten and Fireworks GLM) a particle would close the call and
      // lose its arguments; after the calls (DeepSeek, OpenRouter) it would open an empty text part

      // delta: Reasoning Content [Deepseek, 2025-01-20]
      let deltaHasReasoning = false;
      if (typeof delta.reasoning_content === 'string' && (delta.reasoning_content || !delta.content)) {

        if (delta.reasoning_content)
          pt.appendReasoningText(delta.reasoning_content);
        deltaHasReasoning = true;

      }
      // delta: Reasoning Details (Structured) [OpenRouter, 2025-01-20]
      else if (Array.isArray(delta.reasoning_details)) {

        for (const reasoningDetail of delta.reasoning_details) {
          // Extract text from reasoning blocks based on type
          if (reasoningDetail.type === 'reasoning.text') {
            if (typeof reasoningDetail.text === 'string') {
              pt.appendReasoningText(reasoningDetail.text);
              deltaHasReasoning = true;
            }
            // else: empty reasoning chunk, e.g. "{ type: 'reasoning.text' }", skip
          }
          // Summaries can also be shown as reasoning
          else if (reasoningDetail.type === 'reasoning.summary' && typeof reasoningDetail.summary === 'string') {
            // pt.appendReasoningText(`[Summary] ${reasoningDetail.summary}`);
            pt.appendReasoningText(reasoningDetail.summary);
            deltaHasReasoning = true;
          }
          // 'encrypted' type - reasoning happened but not returned, skip
          else if (reasoningDetail.type === 'reasoning.encrypted') {
            // NOTE: Anthropic supports this, and we do too, but.. not now
            // reasoning happened but not returned, skip
          } else
            console.log('AIX: OpenAI-dispatch: unexpected reasoning detail type:', reasoningDetail);
        }

      }
      // delta: plain 'reasoning' string [2026-08-16] - hosts that emit delta.reasoning and no reasoning_content: Modular Cloud
      // z-ai/glm-5.2 + moonshotai/kimi-k2.7-code (minimax-m3 on the same host uses reasoning_content - per-model, not per-host),
      // Groq + Cerebras gpt-oss-120b, TogetherAI DeepSeek-V4-Flash - all previously declared-but-dropped reasoning.
      // Last in the chain: OpenRouter/Nous send the same text in both 'reasoning' and 'reasoning_details', handled above.
      else if (typeof delta.reasoning === 'string' && delta.reasoning) {

        pt.appendReasoningText(delta.reasoning);
        deltaHasReasoning = true;

      }

      // delta: Text
      if (typeof delta.content === 'string') {

        if (delta.content) {
          accumulator.content = (accumulator.content || '') + delta.content;
          pt.appendAutoText_weak(delta.content);
        }

      }

      // [Mistral, 2025-10-15] SPEC-VIOLATION Text (array format from Mistral thinking models)
      else if (Array.isArray(delta.content)) {
        for (const contentBlock of delta.content)
          if (contentBlock.type === 'thinking' && Array.isArray(contentBlock.thinking)) {
            // Extract text from thinking blocks and send as reasoning
            for (const thinkingPart of contentBlock.thinking)
              if (thinkingPart.type === 'text' && typeof (thinkingPart.text as unknown) === 'string') {
                pt.appendReasoningText(thinkingPart.text);
                deltaHasReasoning = true;
              } else {
                // Handle other thinking part types if necessary
                console.log('AIX: OpenAI-dispatch: unexpected thinking part type from Mistral:', thinkingPart);
              }
          }
          // [Mistral, 2026-11-17]
          else if (contentBlock.type === 'text' && typeof contentBlock.text === 'string') {
            if (contentBlock.text) {
              accumulator.content = (accumulator.content || '') + contentBlock.text;
              pt.appendAutoText_weak(contentBlock.text);
            }
          } else {
            // Handle other content types if necessary
            console.log('AIX: OpenAI-dispatch: unexpected content block type from Mistral:', contentBlock);
          }
      }

      // 2025-03-26: we don't have the full concurrency combinations of content/reasoning/reasoning_content yet
      // if (delta.content !== undefined && delta.content !== null)
      //   throw new Error(`unexpected delta content type: ${typeof delta.content}`);

      // delta: Tool Calls
      for (const deltaToolCall of (delta.tool_calls || [])) {

        // validation
        if (deltaToolCall.type != null && deltaToolCall.type !== 'function'
          && deltaToolCall.type !== 'builtin_function' // [Moonshot, 2025-11-09] Support Moonshot-over-OpenAI builtin tools
        )
          throw new Error(`unexpected tool_call type: ${deltaToolCall.type}`);

        // Creation -  Ensure the tool call exists in our accumulated structure
        const tcIndex = deltaToolCall.index ?? accumulator.tool_calls.length;
        if (!accumulator.tool_calls[tcIndex]) {
          const created = accumulator.tool_calls[tcIndex] = {
            id: deltaToolCall.id || serverSideId('aix-tool-call-id'),
            type: 'function',
            function: {
              name: deltaToolCall.function.name ?? '',
              arguments: deltaToolCall.function.arguments || '',
            },
          };
          pt.startFunctionCallInvocation(created.id, created.function.name, 'incr_str', created.function.arguments);
          continue; // not 'break': a chunk can carry several calls (Mistral, Cerebras and NVIDIA send parallel calls whole, in one chunk)
        }

        // Updating arguments
        const accumulatedToolCall = accumulator.tool_calls[tcIndex];

        // Validate
        if (deltaToolCall.id && deltaToolCall.id !== accumulatedToolCall.id)
          throw new Error(`unexpected tool_call id change: ${deltaToolCall.id}`);
        if (deltaToolCall.function.name)
          throw new Error(`unexpected tool_call name change: ${deltaToolCall.function.name}`);

        // It's an arguments update - send it
        if (deltaToolCall.function?.arguments) {
          accumulatedToolCall.function.arguments += deltaToolCall.function.arguments;
          pt.appendFunctionCallInvocationArgs(accumulatedToolCall.id, deltaToolCall.function.arguments);
        }

      } // .choices.tool_calls[]

      // [OpenAI, 2025-03-11] delta: Annotations[].url_citation
      if (delta.annotations !== undefined) {

        if (Array.isArray(delta.annotations)) {
          for (const { type: annotationType, url_citation: urlCitation } of delta.annotations) {
            if (annotationType !== 'url_citation')
              throw new Error(`unexpected annotation type: ${annotationType}`);
            pt.appendUrlCitation(urlCitation.title, urlCitation.url, undefined, urlCitation.start_index, urlCitation.end_index, undefined, undefined);
          }
        } else {
          // we don't abort for this issue - for our users
          console.log('AIX: OpenAI-dispatch: unexpected annotations:', delta.annotations);
        }

      }

      // [OpenAI, 2024-10-17] delta: Audio (streaming)
      if (delta.audio) {

        // NOTE: this is a bit convoluted because the presence/absence of fields indicates 'begin/middle/end'
        if (delta.audio.id && !delta.audio.data) {
          // First chunk: id + maybe data
          if (accumulator.audio?.data.length)
            console.warn('[OpenAI] Starting new audio stream while previous stream has data');
          accumulator.audio = {
            id: delta.audio.id,
            data: delta.audio.data || '',
            transcript: '',
          };
        }

        // Middle chunks
        if (accumulator.audio) {
          const acc = accumulator.audio;
          if (delta.audio.data) acc.data += delta.audio.data;
          if (delta.audio.transcript) acc.transcript += delta.audio.transcript;

          // Ending chunk
          if (delta.audio.expires_at) {
            if (acc.data?.length) {
              try {
                // OpenAI sends PCM16 audio data that needs to be converted to WAV
                const a = openaiConvertPCM16ToWAV(acc.data);
                pt.appendAudioInline(a.mimeType, a.base64Data, acc.transcript || 'OpenAI Generated Audio', `OpenAI ${json.model || ''}`.trim(), a.durationMs);
                // Audio models don't send finish_reason; treat successful audio completion as 'ok'
                pt.setTokenStopReason('ok');
              } catch (error) {
                console.warn('[OpenAI] Failed to process streaming audio:', error);
                pt.addDialectIssue({ code: 'dispatch-parse', text: _AUDIO_FAILED_TEXT, detail: safeErrorString(error) ?? undefined }, 'srv-warn');
                pt.setDialectEnded('issue-dialect');
              }
            } else
              console.warn('[OpenAI] Ignoring audio expires_at without a valid audio stream');

          }
        }
      }

      // [OpenRouter, 2025-12-31] Extension for receiving Images (streaming)
      if (delta.images && Array.isArray(delta.images)) {
        for (const imageObj of delta.images) {
          if (imageObj?.image_url?.url) {
            const imageUrl = imageObj.image_url.url;
            // Extract mime type and base64 data from data URL: "data:image/png;base64,..."
            const match = imageUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              const [, mimeType, base64Data] = match;
              pt.appendImageInline(mimeType, base64Data, 'Generated image', `OpenRouter ${json.model || ''}`.trim(), '' /* prompt is unknown */);
            }
          }
        }
      }

      // Token Stop Reason - usually missing in all but the last chunk, but we don't rely on it
      if (finish_reason) {
        // [Z.ai, 2026-02-26] 'network_error' is an upstream error, not a normal stop reason
        if (finish_reason === 'network_error') {
          pt.addDialectIssue(_NETWORK_ERROR_ISSUE, 'srv-warn');
          pt.setDialectEnded('issue-dialect');
        } else {
          const [tokenStopReason, stopIssue] = _fromFinish(finish_reason, native_finish_reason);
          if (tokenStopReason !== null)
            pt.setTokenStopReason(tokenStopReason);
          // once: a streamed finish can repeat (the usage chunk repeats it)
          if (stopIssue && !stopIssueStated) {
            stopIssueStated = true;
            pt.addDialectIssue(stopIssue, tokenStopReason === 'cg-issue' ? 'srv-warn' : false);
          }
        }
      }

    } // .choices[]

  };
}


/// OpenAI non-streaming ChatCompletions

export function createOpenAIChatCompletionsParserNS(ortFetchCountable = false): ChatGenerateParseFunction {
  const parserCreationTimestamp = Date.now();
  let progressiveCitationNumber = 1;

  return function(pt: IParticleTransmitter, eventData: string, _eventName?: string, context?: ChatGenerateParseContext) {

    // Throws on malformed event data
    const completeData = JSON.parse(eventData);

    // [OpenRouter/others] transmits upstream errors pre-parsing (object wouldn't be valid)
    if (_forwardOpenRouterDataError(completeData, pt, context))
      return pt.setDialectEnded('issue-dialect');

    // [OpenAI] we don't know yet if warning messages are sent in non-streaming - for now we log
    if (completeData.warning)
      console.log('AIX: OpenAI-dispatch-NS warning:', completeData.warning);

    // [OpenRouter] Extract provider routing info (before Zod parsing strips unknown fields)
    if (typeof completeData?.provider === 'string' && completeData.provider)
      pt.setProviderInfraLabel(completeData.provider);

    // Parse the complete response

    // [Fixup, 2025-11-11] Some OpenAI-compatible APIs omit the 'object' field - inject it if needed
    let json: OpenAIWire_API_Chat_Completions.Response;
    const parseResult = OpenAIWire_API_Chat_Completions.Response_schema.safeParse(completeData);
    if (!parseResult.success) {
      // Attempt recovery by injecting missing 'object' field
      const recoveredData = { object: 'chat.completion', ...completeData };
      json = OpenAIWire_API_Chat_Completions.Response_schema.parse(recoveredData);
    } else
      json = parseResult.data;

    // -> Model
    if (json.model)
      pt.setModelName(json.model);

    // -> Metrics: timing always, tokens only when the usage block carries them (#1149)
    pt.updateMetrics(_fromOpenAIMetrics(json.usage, parserCreationTimestamp, undefined, ortFetchCountable));

    // Assumption/validate: expect 1 completion, or stop
    if (json.choices.length !== 1)
      throw new Error(`expected 1 completion, got ${json.choices.length}`);

    for (const { index, message, finish_reason, native_finish_reason } of json.choices) {

      // n=1 -> single Choice only
      if (index !== 0)
        throw new Error(`expected completion index 0, got ${index}`);

      // handle missing content
      if (!message)
        throw new Error(`server response missing content (finish_reason: ${finish_reason})`);

      // message: Text
      if (typeof message.content === 'string') {
        if (message.content) {
          // we will return the EXACT content for non-streaming calls, hence we don't call `appendAutoText_weak` here
          pt.appendText(message.content);
        }
      }
      // [Mistral, 2025-10-15] SPEC-VIOLATION Text (array format from Mistral thinking models - non-streaming)
      else if (Array.isArray(message.content)) {
        for (const contentBlock of message.content) {
          // handle thinking blocks
          if (contentBlock.type === 'thinking' && Array.isArray(contentBlock.thinking)) {
            for (const thinkingPart of contentBlock.thinking) {
              if (thinkingPart.type === 'text' && typeof (thinkingPart.text as unknown) === 'string')
                pt.appendReasoningText(thinkingPart.text);
              else
                console.warn('AIX: OpenAI-dispatch-NS: unexpected thinking part type:', thinkingPart); // back to the future
            }
          }
          // text blocks
          else if (contentBlock.type === 'text' && typeof contentBlock.text === 'string')
            pt.appendText(contentBlock.text);
          else
            console.warn('AIX: OpenAI-dispatch-NS: unexpected content block type:', contentBlock); // back to the future
        }
      } else if (message.content !== undefined && message.content !== null)
        throw new Error(`unexpected message content type: ${typeof message.content}`);

      // [DeepSeek, 2026-04-24] Non-streaming reasoning_content -> 'ma' reasoning part (mirror of streaming path above)
      let messageHasReasoning = false;
      if (typeof message.reasoning_content === 'string' && message.reasoning_content) {
        pt.appendReasoningText(message.reasoning_content);
        messageHasReasoning = true;
      }

      // [OpenRouter, 2025-01-20] Handle structured reasoning_details
      if (Array.isArray(message.reasoning_details)) {
        for (const reasoningDetail of message.reasoning_details) {
          if (reasoningDetail.type === 'reasoning.text') {
            if (typeof reasoningDetail.text === 'string') {
              pt.appendReasoningText(reasoningDetail.text);
              messageHasReasoning = true;
            }
            // else: empty reasoning chunk, e.g. "{ type: 'reasoning.text' }", skip
          } else if (reasoningDetail.type === 'reasoning.summary' && typeof reasoningDetail.summary === 'string') {
            // pt.appendReasoningText(`[Summary] ${reasoningDetail.summary}`);
            pt.appendReasoningText(reasoningDetail.summary);
            messageHasReasoning = true;
          } else if (reasoningDetail.type === 'reasoning.encrypted') {
            // reasoning happened but not returned, skip
          } else
            console.log('AIX: OpenAI-dispatch-NS: unexpected reasoning detail type:', reasoningDetail);
        }
      }

      // [2026-08-16] plain 'reasoning' string (Modular glm-5.2/kimi-k2.7-code return it with reasoning_content: null; also Groq/Cerebras
      // gpt-oss-120b, Together DeepSeek-V4-Flash), fallback only - mirror of the streaming path above
      if (!messageHasReasoning && typeof message.reasoning === 'string' && message.reasoning)
        pt.appendReasoningText(message.reasoning);

      // message: Tool Calls
      for (const toolCall of (message.tool_calls || [])) {

        // [Mistral] we had to relax the parser to miss type: 'function', as Mistral does not generate it
        // Note that we relaxed the
        const mayBeMistral = toolCall.type === undefined;

        if (toolCall.type !== 'function' && !mayBeMistral
          && toolCall.type !== 'builtin_function' // [Moonshot, 2025-11-09] Support Moonshot-over-OpenAI builtin tools
        )
          throw new Error(`unexpected tool_call type: ${toolCall.type}`);
        pt.startFunctionCallInvocation(toolCall.id, toolCall.function.name, 'incr_str', toolCall.function.arguments);
        pt.endMessagePart();
      } // .choices.tool_calls[]

      // [OpenAI, 2025-03-11] message: Annotations[].url_citation
      if (message.annotations !== undefined) {

        if (Array.isArray(message.annotations)) {
          for (const { type: annotationType, url_citation: urlCitation } of message.annotations) {
            if (annotationType !== 'url_citation')
              throw new Error(`unexpected annotation type: ${annotationType}`);
            pt.appendUrlCitation(urlCitation.title, urlCitation.url, undefined, urlCitation.start_index, urlCitation.end_index, undefined, undefined);
          }
        } else {
          // we don't abort for this issue
          console.log('AIX: OpenAI-dispatch-NS unexpected annotations:', message.annotations);
        }

      }

      // [OpenAI, 2024-10-17] message: Audio output (non-streaming only)
      if (message.audio && typeof message.audio === 'object' && 'data' in message.audio) {
        try {
          // OpenAI sends PCM16 audio data that needs to be converted to WAV
          const a = openaiConvertPCM16ToWAV(message.audio.data);
          pt.appendAudioInline(a.mimeType, a.base64Data, message.audio.transcript || 'OpenAI Generated Audio', `OpenAI ${json.model || ''}`.trim(), a.durationMs);
        } catch (error) {
          console.warn('[OpenAI] Failed to process audio:', error);
          pt.addDialectIssue({ code: 'dispatch-parse', text: _AUDIO_FAILED_TEXT, detail: safeErrorString(error) ?? undefined }, 'srv-warn');
          pt.setDialectEnded('issue-dialect');
        }
      }

      // [OpenRouter, 2025-12-31] Extension for receiving Images (non-streaming)
      if (message.images && Array.isArray(message.images)) {
        for (const imageObj of message.images) {
          if (imageObj?.image_url?.url) {
            const imageUrl = imageObj.image_url.url;
            // Extract mime type and base64 data from data URL: "data:image/png;base64,..."
            const match = imageUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              const [, mimeType, base64Data] = match;
              pt.appendImageInline(mimeType, base64Data, 'Generated image', `OpenRouter ${json.model || ''}`.trim(), '' /* prompt is unknown */);
            }
          }
        }
      }

      // Token Stop Reason - expected to be set; after the content above, which can still fail
      // [Z.ai, 2026-02-26] 'network_error' is an upstream error, not a normal stop reason
      if (finish_reason === 'network_error') {
        pt.addDialectIssue(_NETWORK_ERROR_ISSUE, 'srv-log');
        pt.setDialectEnded('issue-dialect');
      } else {
        const [tokenStopReason, stopIssue] = _fromFinish(finish_reason, native_finish_reason);
        if (tokenStopReason !== null)
          pt.setTokenStopReason(tokenStopReason);
        if (stopIssue)
          pt.addDialectIssue(stopIssue, tokenStopReason === 'cg-issue' ? 'srv-warn' : false);
      }

    } // .choices[]

    // [Perplexity] .search_results
    if (json.search_results && Array.isArray(json.search_results)) {

      for (const searchResult of json.search_results) {
        const url = searchResult?.url;
        if (url) {
          // Append the new citation
          let pubTs: number | undefined;
          if (searchResult.date) {
            const date = new Date(searchResult.date);
            if (!isNaN(date.getTime()))
              pubTs = date.getTime();
          }
          pt.appendUrlCitation(searchResult.title || '', url, progressiveCitationNumber++, undefined, undefined, undefined, pubTs);
        }
      }

    }
    // [Perplexity] .citations (DEPRECATED)
    // if (json.citations && Array.isArray(json.citations)) {
    //
    //   for (const citationUrl of json.citations)
    //     if (typeof citationUrl === 'string')
    //       pt.appendUrlCitation('', citationUrl, progressiveCitationNumber++, undefined, undefined, undefined);
    //
    // }

  };
}


function _fromOpenAIFinishReason(finish_reason: string | null | undefined) {
  // expected: can be missing or nullified in certain cases - both for the streaming and non-streaming versions
  if (!finish_reason)
    return null;
  switch (finish_reason) {

    // [OpenAI] normal reach of a stop condition
    case 'stop':
    case 'stop_sequence': // [OpenRouter] Anthropic Claude 1
    case 'end_turn': // [OpenRouter] Anthropic Claude 3.5 backend
    case 'COMPLETE': // [OpenRouter] Command R+
    case 'eos': // [OpenRouter] Phind: CodeLlama
    case 'STOP': // some OpenAI-compatible gateways upper-case it
      return 'ok';

    // [OpenAI] finished due to requesting tool+ to be called
    case 'tool_calls':
      return 'ok-tool_invocations';

    // [OpenAI] broken due to reaching the max tokens limit
    case 'length':
      return 'out-of-tokens';

    // [OpenAI] broken due to filtering
    case 'content_filter':
      return 'filter-content';
  }

  // Developers: show more finish reasons (not under flag for now, so we can add to the supported set)
  console.warn('AIX: OpenAI-dispatch unexpected finish_reason:', finish_reason);
  return null;
}

/**
 * The stop reason of a finish, and the issue that explains it when the finish is a filter or an error. The parser states the
 * issue once, after the stop reason, and does not end the read: the usage chunk that follows still counts.
 * - a filter stop carries the vendor's finish reason ([OpenRouter] the provider's own, when given); its sentence is the stop reason's
 * - [OpenRouter] finish_reason 'error', one of its normalized values: the provider failed the reply, or stopped it for a
 *   reason with no normalized name; native_finish_reason is the provider's own
 */
function _fromFinish(finishReason: string | null | undefined, nativeFinishReason: string | null | undefined): [AixWire_Particles.GCTokenStopReason | null, ParticleDialectIssue | undefined] {
  if (finishReason === 'error') {
    const causeCode = nativeFinishReason || undefined;
    // [OpenRouter -> Gemini] a recitation stop arrives as 'error'
    if (nativeFinishReason === 'RECITATION')
      return ['filter-recitation', { code: 'model-filter', causeCode }];
    return ['cg-issue', { causeCode, text: `The provider ended the reply with an error${nativeFinishReason ? ` (${nativeFinishReason})` : ''}.` }];
  }
  const tokenStopReason = _fromOpenAIFinishReason(finishReason);
  const vendorReason = nativeFinishReason || finishReason;
  return [tokenStopReason, tokenStopReason?.startsWith('filter-') && vendorReason ? { code: 'model-filter', causeCode: vendorReason } : undefined];
}

/** [Z.ai] finish_reason 'network_error': the vendor's only words are the finish reason */
const _NETWORK_ERROR_ISSUE: ParticleDialectIssue = { text: 'The service reported a network error.', causeCode: 'network_error' };

/** Our conversion of the model's PCM16 audio failed: the detail is the conversion's error */
const _AUDIO_FAILED_TEXT = 'The audio the model generated could not be processed.';

function _fromOpenAIMetrics(usage: OpenAIWire_API_Chat_Completions.Response['usage'], parserCreationTimestamp: number, timeToFirstEvent: number | undefined, ortFetchCountable: boolean): AixWire_Particles.CGSelectMetrics {

  // Time Metrics - measured locally (parser-creation -> now), independent of the upstream `usage` block.
  // Emitted UNCONDITIONALLY so the run duration (`dtAll`) survives even when a provider omits usage or its
  // completion tokens; gating timing behind usage-presence would silently discard it (#1149, cf. #1143).
  const metricsUpdate: AixWire_Particles.CGSelectMetrics = {
    // dtInner: openAI is not reporting the time as seen by the servers
    dtAll: Date.now() - parserCreationTimestamp,
  };
  if (timeToFirstEvent !== undefined)
    metricsUpdate.dtStart = timeToFirstEvent;

  // Token Metrics - only when the upstream usage block carries completion tokens
  if (usage?.completion_tokens === undefined) {
    // Warn (dev) when usage is present but lacks completion tokens, so we may adjust for Non-OpenAI APIs
    if (usage)
      console.log('[DEV] AIX: OpenAI-dispatch missing completion tokens in usage', { usage });
    return metricsUpdate;
  }

  metricsUpdate.TIn = usage.prompt_tokens ?? undefined;
  metricsUpdate.TOut = usage.completion_tokens;

  // Input Metrics

  // Input redistribution: Cache Read
  if (usage.prompt_tokens_details) {
    // TODO Input redistribution: Audio tokens
    // const TAudioIn = usage.prompt_tokens_details.audio_tokens ?? undefined;
    const TCacheRead = usage.prompt_tokens_details.cached_tokens ?? undefined;
    if (TCacheRead !== undefined && TCacheRead > 0) {
      metricsUpdate.TCacheRead = TCacheRead;
      if (metricsUpdate.TIn !== undefined)
        metricsUpdate.TIn -= TCacheRead;
    }

    // [OpenRouter, 2026-07-10] Input redistribution: Cache Write (paid-write providers via OR: Anthropic, Qwen)
    const TCacheWrite = usage.prompt_tokens_details.cache_write_tokens ?? undefined;
    if (TCacheWrite !== undefined && TCacheWrite > 0) {
      metricsUpdate.TCacheWrite = TCacheWrite;
      if (metricsUpdate.TIn !== undefined)
        metricsUpdate.TIn -= TCacheWrite;
    }
  }

  // [DeepSeek] Input redistribution: Cache Read
  if (usage.prompt_cache_hit_tokens !== undefined) {
    const TCacheRead = usage.prompt_cache_hit_tokens;
    if (TCacheRead > 0) {
      metricsUpdate.TCacheRead = TCacheRead;
      if (usage.prompt_cache_miss_tokens !== undefined)
        metricsUpdate.TIn = usage.prompt_cache_miss_tokens;
    }
  }

  // Output Metrics

  // Output breakdown: Reasoning
  if (usage.completion_tokens_details) {
    const TOutReasoning = usage.completion_tokens_details.reasoning_tokens ?? undefined;
    if (TOutReasoning !== undefined)
      metricsUpdate.TOutR = TOutReasoning;
    // TODO: Output breakdown: Audio / Image
    // const TOutAudio = details.audio_tokens ?? undefined;
    // const TOutImage = details.image_tokens ?? undefined;
  }


  // Upstream Cost Reporting

  // [Perplexity, 2025-10-20] - cost as object with total_cost
  // [OpenRouter, 2025-10-22] - cost as direct number
  if (usage.cost !== null && usage.cost !== undefined) {
    if (typeof usage.cost === 'number') {
      // OpenRouter sends cost directly as a number
      metricsUpdate.$cReported = Math.round(usage.cost * 100 * 10000) / 10000;
    } else if (typeof usage.cost === 'string') {
      // [OpenAI-compatible relays, 2026-11] the same, as a decimal string
      const cost = Number(usage.cost);
      if (Number.isFinite(cost))
        metricsUpdate.$cReported = Math.round(cost * 100 * 10000) / 10000;
    } else if (typeof usage.cost === 'object' && 'total_cost' in usage.cost && typeof usage.cost.total_cost === 'number') {
      // Perplexity sends cost as an object with total_cost
      metricsUpdate.$cReported = Math.round(usage.cost.total_cost * 100 * 10000) / 10000;
    }
  }

  // [OpenRouter, 2026-09-08] server tools: searches run by OpenRouter (or by the provider on the 'native' engine),
  // also reported for the legacy 'web' plugin. [OpenRouter, 2026-11-06, hypothesis: derived, the counter is undocumented] Fetches have no counter of their own: tool_calls_executed counts every server tool
  // call OpenRouter runs, so fetches (failed ones included) are what remains after the searches only when the request carried no
  // other server tool - the dispatch says so. Fetches a provider runs natively (Anthropic, Claude 5.x) are on no counter (#1283)
  const ortWebSearches = usage.server_tool_use_details?.web_search_requests;
  if (ortWebSearches)
    metricsUpdate.nWebSearch = ortWebSearches;
  const ortWebFetches = !ortFetchCountable ? 0 : (usage.server_tool_use_details?.tool_calls_executed ?? 0) - (ortWebSearches ?? 0);
  if (ortWebFetches > 0)
    metricsUpdate.nWebFetch = ortWebFetches;

  return metricsUpdate;
}

/**
 * In-band upstream error: unwind to the operation retrier when transient and attempts remain, else queue it as the issue
 * that fails the generation (the caller ends the read).
 *
 * Transient, by HTTP-equivalent status:
 * [OpenRouter] after the 200, errors arrive as a chunk with a top-level `error` whose numeric `code` mirrors the HTTP status:
 * 429 rate limited (platform or upstream provider), 502 model down or invalid upstream response. A provider dropping
 * mid-stream carries code 'server_error'.
 * Not retried: 503 is "no provider meets your routing requirements" (an outcome of the request, not a blip), 408 timed out
 * (a retry repeats the wait), and the 4xx family (credits, moderation, bad request).
 * https://openrouter.ai/docs/api-reference/errors - https://openrouter.ai/docs/api-reference/streaming
 * [OpenAI and compatible] the named codes ('server_error', 'rate_limit_exceeded', 'resource_unavailable', ...) are the
 * shared table, with the reasoning on each row and on the retry loops around this parser: openAITransientErrorToHttpStatus.
 *
 * @param retryContext only when a whole-operation retry is harmless: nothing has been streamed to the user yet
 */
function _transmitOrRetryUpstreamError(error: _InBandError, pt: IParticleTransmitter, retryContext: ChatGenerateParseContext | undefined): void {
  const status = typeof error.code === 'number' ? error.code : typeof error.code === 'string' ? Number(error.code) : NaN;
  const retryHttpStatus: 429 | 500 | 502 | 529 | undefined = status === 429 ? 429 : status === 502 ? 502 : openAITransientErrorToHttpStatus(error);
  const retryUpstreamCode = typeof error.code === 'string' ? error.code : undefined;
  if (retryHttpStatus && retryContext?.hasRetriesForHttpStatus(retryHttpStatus, retryUpstreamCode))
    throw new OperationRetrySignal(safeErrorString(error) || 'unknown.', { causeHttp: retryHttpStatus, causeConn: retryUpstreamCode });
  pt.addDialectIssue(_inBandErrorFacts(error), openAIUpstreamErrorLogLevel(error));
}

type _InBandError = { type?: string | null, code?: string | number | null, message?: string | null, param?: string | null, metadata?: unknown };

/**
 * The issue of an in-band error object. `text`: the vendor's message (none: the record's own sentence). `causeCode`: the
 * first code-shaped of the string code, the numeric one ([OpenRouter] it mirrors an HTTP status, but the stream was a 200)
 * and the type, as in the Responses parser. `detail`: [OpenRouter] the upstream provider's own error, unwrapped from
 * `metadata`; the type when it is not the cause code; a string code that is not a code; the param. With no message, the whole object.
 */
function _inBandErrorFacts(error: _InBandError): Pick<ParticleDialectIssue, 'text' | 'causeCode' | 'detail'> {
  const message = typeof error.message === 'string' ? error.message : '';
  const stringCode = typeof error.code === 'string' && error.code ? error.code : undefined;
  const causeCode = aixIssueCodeShaped(stringCode) ?? (typeof error.code === 'number' ? String(error.code) : undefined) ?? aixIssueCodeShaped(error.type);
  if (!message)
    return { causeCode, detail: _compactJson(error) };
  const cause = openRouterErrorMetadataString(error.metadata);
  const typeLine = error.type && error.type !== causeCode ? `type: ${error.type}` : undefined;
  const proseCode = stringCode && !aixIssueCodeShaped(stringCode) ? `code: ${stringCode}` : undefined;
  const detail = [cause, typeLine, proseCode, error.param ? `param: ${error.param}` : undefined].filter(Boolean).join(' - ');
  return { text: message, causeCode, ...(detail && { detail }) };
}

function _compactJson(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/**
 * If there's an error in the pre-decoded message, push it down to the particle transmitter.
 * @param retryContext only when a whole-operation retry is harmless: nothing has been streamed to the user yet
 */
function _forwardOpenRouterDataError(parsedData: any, pt: IParticleTransmitter, retryContext: ChatGenerateParseContext | undefined) {

  // operate on .error
  if (!parsedData || !parsedData.error) return false;
  const { error } = parsedData;

  // require .message/.code to consider this a valid error object
  if (!(typeof error === 'object') || !('message' in error) /*|| !('code' in error) */) { // .code is optional for LM Studio and others
    console.log('AIX: OpenAI-dispatch ignored error:', { error });
    return false;
  }

  // Transient and retries left: unwind to the operation retrier, else queue the issue
  _transmitOrRetryUpstreamError(error, pt, retryContext);
  return true;
}


/** Convert OpenAI PCM16 audio to WAV format - 24kHz sample rate, 1 channel (mono), 16 bits per sample */
function openaiConvertPCM16ToWAV(base64PCMData: string): {
  mimeType: string;
  base64Data: string;
  durationMs: number;
} {
  // OpenAI 'pcm16' audio format: PCM16, 24kHz, mono
  const format = {
    sampleRate: 24000,
    channels: 1,
    bitsPerSample: 16,
  };

  const pcmBytes = convert_Base64_To_UInt8Array(base64PCMData, 'openai.parser.pcm16');

  const wavBytes = createWAVFromPCM(pcmBytes, format);
  const durationMs = calculateDurationMs(pcmBytes.length, format);

  return {
    mimeType: 'audio/wav',
    base64Data: convert_UInt8Array_To_Base64(wavBytes, 'openai.parser.pcm16'),
    durationMs,
  };
}
