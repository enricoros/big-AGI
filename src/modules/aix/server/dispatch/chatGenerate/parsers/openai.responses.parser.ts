import { safeErrorString } from '~/server/wire';

import { hasKeys } from '~/common/util/objectUtils';
import { usdToCents } from '~/common/util/costUtils';

import type { AixWire_Particles, AixWire_Vendors } from '../../../api/aix.wiretypes';
import type { ChatGenerateParseContext, ChatGenerateParseFunction } from '../chatGenerate.dispatch';
import type { IParticleTransmitter, ParticleDialectIssue, ParticleServerLogLevel } from './IParticleTransmitter';
import { AIX_OAI_DEFAULT_IMAGE_GEN_MODEL } from '../adapters/openai.responsesCreate';
import { aixResilientUnknownValue } from '../../../api/aix.resilience';
import { openAITransientErrorToHttpStatus, openAIUpstreamErrorLogLevel } from './openai.error-severity';
import { stripXAIDefectiveCitations, XAIDefectiveCitationsFilter } from './xai.transform-citationsLeak';

import { OpenAIWire_API_Responses, OpenAIWire_Responses_Items, OpenAIWire_Responses_Tools } from '../../wiretypes/openai.wiretypes';
import { OperationRetrySignal } from '../chatGenerate.operation-retry';


// configuration
const OPENAI_RESPONSES_DEBUG_EVENT_SEQUENCE = false; // true: shows the sequence of events
const OPENAI_RESPONSES_SALVAGE_FAILED = true; // #1149: 'failed' responses whose message completed (and streamed) are successes wrapped by a post-generation rate-limit check - false: restore fatal-on-error
const OPENAI_RESPONSES_SAME_PART_SPACER = '\n\n';
const INLINE_IMAGE_SKIP_RESIZE_MAX_B64_BYTES = 250_000; // skip resize for small images (e.g. code interpreter charts)
const OPENAI_DEFAULT_CONTAINER_TTL_MS = 20 * 60 * 1000; // OpenAI code-interpreter containers expire after 20 min of inactivity (per docs); we stamp this so the client's reuse walk skips stale handles


/**
 * Wishlist marker: hosted tool calls (web_search_call, image_generation_call, ...) are rendered via ephemeral
 * OperationState/inline-asset paths and are NOT round-tripped as structured fragments (breaks stateless multi-turn
 * with reasoning models). NOTE: code_interpreter_call IS now round-tripped (see openai.responsesCreate.ts).
 * See PRD.FUTURE-atol.md "Wishlist: Hosted tool invocations as first-class fragments".
 */
// const _hostedToolWishlistSeen = new Set<string>();
function _hostedToolWishlistHint(family: 'web_search' | 'image_generation' | 'code_interpreter' | 'custom_tool'): void {
  // if (_hostedToolWishlistSeen.has(family)) return;
  // _hostedToolWishlistSeen.add(family);
  // NOTE: disable the log because it's logging all the time evenrwyehre; just implement this
  // console.log(`[DEV] AIX: ATOL wishlist - hosted '${family}' call observed; not round-tripped as a structured fragment yet (see kb/product/PRD.FUTURE-atol.md)`);
}


/**
 * Safely sanitizes a URL for display in placeholders by removing query parameters and paths
 * to prevent leaking sensitive information while keeping the domain recognizable.
 */
function sanitizeUrlForDisplay(url: string | null): string {
  if (!url) return 'unknown';
  try {
    const urlObj = new URL(url);
    // Return just the protocol and hostname and path (e.g., "https://example.com/hello/")
    return `${urlObj.protocol}//${urlObj.hostname}${urlObj.pathname}`;
  } catch (error) {
    // If URL parsing fails, try to extract just the domain part manually
    const match = url.match(/^https?:\/\/([^/?#]+)/);
    if (match)
      return `${url.split('://')[0]}://${match[1]}`;
    // Fallback: return a generic indicator
    return 'website';
  }
}


type TResponse = OpenAIWire_API_Responses.Response;
type TOutputItem = OpenAIWire_Responses_Items.OutputItem; // the types this build lists: the parser skips the others (isKnownOutputItem)
type TEventType = OpenAIWire_API_Responses.StreamingEvent['type'];

// cached config for the image_generation hosted tool, captured at response.created
type TImageGenToolCfg = Extract<OpenAIWire_Responses_Tools.Tool, { type: 'image_generation' }>;

/** Extract the image_generation tool config from the echoed tools array (API does not echo `model` per-item). Shared by streaming and non-streaming paths. */
function _findImageGenToolCfg(tools: TResponse['tools']): TImageGenToolCfg | undefined {
  return tools?.find((t): t is TImageGenToolCfg => t.type === 'image_generation');
}

/**
 * #1149 'failed'-response salvage - the single decision point, shared by streaming and NS.
 *
 * OpenAI can wrap a genuinely-COMPLETE response as 'failed': the TPM rate-limit check runs against actual
 * usage mid-flight (not just at admission), so reasoning+search runs can trip it AFTER the final message
 * fully generated and streamed. The wire shows 'error' (rate_limit_exceeded) -> 'response.failed', whose
 * .output still carries the message with status 'completed' - that per-item status is the authoritative
 * "generation finished" signal. Streaming callers additionally require `R.hasEmittedText` (the text actually
 * reached the client), so a completed-but-never-streamed message can't render as an empty success; the NS
 * parser needs no such check, as it emits content from this same .output.
 * Empirical 2026-07-03 (5/5 GPT-5.5 Pro + web_search repros); same upstream behavior independently hit by
 * vercel/ai#6534 and openai/codex#10055.
 *
 * Only the LAST output item counts (#1208): a message that completed and was then followed by more items (a
 * hosted code_interpreter_call, a function_call, ...) is an intermediate step, not the answer - the failure cut
 * the turn short, and salvaging it rendered a truncated reply as a clean success with no usage and no error.
 */
function _isSalvageableFailedOutput(output: TResponse['output']): boolean {
  if (!OPENAI_RESPONSES_SALVAGE_FAILED || !output.length) return false;
  const lastItem = output[output.length - 1];
  return OpenAIWire_Responses_Items.isKnownOutputItem(lastItem) && lastItem.type === 'message' && lastItem.status === 'completed';
}

/** Events that end an open part with no `.done` of its own: the next item (xAI runs items in parallel, Sakana closes no part), a cut, a failure */
const PART_CLOSING_EVENTS: TEventType[] = ['response.output_item.added', 'response.output_item.done', 'response.incomplete', 'response.failed', 'error'];

/** Response fields that settle while it runs: the status and what comes with it, the served tier, the reasoning the API removed, and created_at, which relays restamp */
const RESPONSE_MOVING_FIELDS = ['status', 'created_at', 'error', 'incomplete_details', 'output', 'usage', 'service_tier', 'tool_usage', 'input_transformations'];

/**
 * We need this just to ensure events are not out of order, as out streaming is progressive
 * and ordered part-by-part.
 *
 * Very simple, just checks for orders, indices, allowed operations.
 */
class ResponseParserStateMachine {

  // timings
  public parserCreationTimestamp = Date.now();
  public timeToFirstEvent: number | undefined; // time to the first event, in ms

  // low-level verifications
  #sequenceNumber: number = 0;
  #sequenceNumberActive: boolean = false; // tracks if sequence_number validation is active
  #expectedEvents: TEventType[] | undefined;

  // most recently updated response object
  #response: TResponse | undefined;

  // outer index pointing at 'message', 'reasoning' and 'function_call'
  #inOutputIndex: number | undefined; // index of the output item being processed
  #inOutputType: TOutputItem['type'] | undefined; // type of the output item being processed

  // indices of the part within the output item
  #contentIndex: number | undefined; // within 'message' output items
  #contentAddSpacer: boolean = false; // whether we need to inject a spacer in the content part
  #summaryIndex: number | undefined; // within 'reasoning' output items
  #summaryAddSpacer: boolean = false; // whether we need to inject a spacer in the summary part

  // streaming state tracking
  #hasFunctionCalls: boolean = false; // tracks if we've seen function_call output items
  public hasEmittedText: boolean = false; // any assistant message text streamed - gates the 'error'/'response.failed' salvage (#1149)
  #responseSealed: boolean = false; // true once response.completed/failed/incomplete has been processed - trailing 'error' events are advisory only
  #pendingError: TPendingError | undefined; // an 'error' event after text, kept for the verdict of the terminal event that follows it (#1149, #1288)

  // hosted tool configuration echo (captured at response.created)
  #imageGenToolCfg: TImageGenToolCfg | undefined;


  // Validations

  validateSequenceNumber(sequenceNumber: number | undefined) {
    // time-to-first-event
    if (this.timeToFirstEvent === undefined)
      this.timeToFirstEvent = Date.now() - this.parserCreationTimestamp;

    // [LiteLLM, 2026-01-29] Handle optional sequence_number for proxy compatibility
    // Once we see a valid sequence_number, we activate validation and require monotonicity
    if (sequenceNumber === undefined) {
      // If validation was previously active, warn about missing sequence number
      if (this.#sequenceNumberActive)
        console.warn(`[DEV] AIX: OpenAI Responses: sequence_number missing after previously seeing valid numbers`);
      return;
    }

    // First valid sequence_number activates validation
    if (!this.#sequenceNumberActive) {
      this.#sequenceNumberActive = true;
      this.#sequenceNumber = sequenceNumber;
    }

    // Validate monotonicity
    if (sequenceNumber !== this.#sequenceNumber)
      console.warn(`[DEV] AIX: OpenAI Responses: sequence mismatch: got ${sequenceNumber}, expected ${this.#sequenceNumber}`);
    this.#sequenceNumber = sequenceNumber + 1;
  }

  validateExpectedEventType(eventType: TEventType) {
    if (!this.#expectedEvents || eventType === 'keepalive' || this.#expectedEvents.includes(eventType))
      return;
    if (PART_CLOSING_EVENTS.includes(eventType))
      return this.expectEvents(undefined);
    console.warn(`[DEV] AIX: OpenAI Responses: unexpected event type: got ${eventType}, expected one of ${this.#expectedEvents.join(', ')}`);
    this.expectEvents(undefined); // [Responses-compatible relays] a part may never close: told once, not for every event after it
  }

  expectEvents(events: TEventType[] | undefined) {
    this.#expectedEvents = (!events || !events.length) ? undefined : events;
  }


  // Response validation

  setResponse(label: string, response: TResponse) {
    if (!this.#response) {
      this.#response = response;
      return false;
    }
    const diff = _warnIfObjectPropertiesDiffer(this.#response, response, RESPONSE_MOVING_FIELDS);
    if (diff)
      console.warn(`[DEV] AIX: ${label}: response differs:`, { diff });
    return !!diff;
  }

  get responseModel() {
    return this.#response?.model;
  }

  get responseId() {
    return this.#response?.id ?? 'new response';
  }


  // Monotonic indices validation

  outputItemEnter(label: TEventType, outputIndex: number, outputType: TOutputItem['type']) {
    const expectedIndex = outputIndex === 0 ? undefined : outputIndex - 1;
    if (this.#inOutputIndex !== expectedIndex || this.#inOutputType !== undefined)
      console.warn(`[DEV] AIX: ${label} - output item enter index/type mismatch: expected ${expectedIndex}/${outputType}, got ${this.#inOutputIndex}/${this.#inOutputType}`);
    this.#inOutputIndex = outputIndex;
    this.#inOutputType = outputType;
    // [2026-06-12] content_index/summary_index are scoped per output item by the protocol: reset on item entry.
    // Without this, a response with a second 'reasoning' (or 'message') item inherits the prior item's index
    // and summaryPartEnter/contentPartEnter warn spuriously (seen with reasoning -> tools -> reasoning flows).
    this.#contentIndex = undefined;
    this.#contentAddSpacer = false;
    this.#summaryIndex = undefined;
    this.#summaryAddSpacer = false;
  }

  outputItemExit(label: TEventType, outputIndex: number, outputType: TOutputItem['type']) {
    if (this.#inOutputIndex !== outputIndex || this.#inOutputType !== outputType)
      console.warn(`[DEV] AIX: ${label} - output item exit index/type mismatch: expected ${outputIndex}/${outputType}, got ${this.#inOutputIndex}/${this.#inOutputType}`);
    // this.#inOutputIndex = undefined; // leave the index to increase
    this.#inOutputType = undefined;
  }

  /** An item of a type this build does not list: its index is taken, none of its events are processed */
  outputItemSkip(outputIndex: number) {
    this.#inOutputIndex = outputIndex;
    this.#inOutputType = undefined;
  }

  outputItemVisit(label: TEventType, outputIndex: number, outputType: TOutputItem['type']) {
    if (this.#inOutputIndex !== outputIndex || this.#inOutputType !== outputType)
      console.warn(`[DEV] AIX: ${label} - output item visit index/type mismatch: expected ${outputIndex}/${outputType}, got ${this.#inOutputIndex}/${this.#inOutputType}`);
    this.#inOutputIndex = outputIndex;
    this.#inOutputType = outputType;
  }


  contentPartEnter(label: TEventType, outputIndex: number, contentIndex: number) {
    this.outputItemVisit(label, outputIndex, 'message');
    const previousIndex = contentIndex === 0 ? undefined : contentIndex - 1;
    if (this.#contentIndex !== previousIndex)
      console.warn(`[DEV] AIX: ${label} - content index mismatch: expected ${previousIndex}, got ${this.#contentIndex}`);
    this.#contentIndex = contentIndex;
    this.#contentAddSpacer = contentIndex > 0;
  }

  contentPartExit(label: TEventType, outputIndex: number, contentIndex: number) {
    this.outputItemVisit(label, outputIndex, 'message');
    if (this.#contentIndex !== contentIndex)
      console.warn(`[DEV] AIX: ${label} - content index mismatch: expected ${contentIndex}, got ${this.#contentIndex}`);
    this.#contentIndex = contentIndex;
  }

  contentPartVisit(label: TEventType, outputIndex: number, contentIndex: number) {
    this.outputItemVisit(label, outputIndex, 'message');
    if (this.#contentIndex !== contentIndex)
      console.warn(`[DEV] AIX: ${label} - content index mismatch: expected ${contentIndex}, got ${this.#contentIndex}`);
    this.#contentIndex = contentIndex;
  }

  contentPartInjectSpacer() {
    if (!this.#contentAddSpacer) return false;
    this.#contentAddSpacer = false;
    return true;
  }


  summaryPartEnter(label: TEventType, outputIndex: number, summaryIndex: number) {
    this.outputItemVisit(label, outputIndex, 'reasoning');
    const previousIndex = summaryIndex === 0 ? undefined : summaryIndex - 1;

    // allow re-entering the same index (there are multiple .added events for the same summary_index)
    const allowedIndices = [previousIndex, summaryIndex];
    if (!allowedIndices.includes(this.#summaryIndex))
      console.warn(`[DEV] AIX: ${label} - summary index mismatch: expected ${previousIndex} or ${summaryIndex}, got ${this.#summaryIndex}`);

    // add spacer when entering a new index, OR when re-entering same index
    const isReenteringSameIndex = this.#summaryIndex === summaryIndex;

    this.#summaryIndex = summaryIndex;
    this.#summaryAddSpacer = summaryIndex > 0 || isReenteringSameIndex;
  }

  summaryPartExit(label: TEventType, outputIndex: number, summaryIndex: number) {
    this.outputItemVisit(label, outputIndex, 'reasoning');
    if (this.#summaryIndex !== summaryIndex)
      console.warn(`[DEV] AIX: ${label} - summary index mismatch: expected ${summaryIndex}, got ${this.#summaryIndex}`);
    this.#summaryIndex = summaryIndex;
  }

  summaryPartVisit(label: TEventType, outputIndex: number, summaryIndex: number) {
    this.outputItemVisit(label, outputIndex, 'reasoning');
    if (this.#summaryIndex !== summaryIndex)
      console.warn(`[DEV] AIX: ${label} - summary index mismatch: expected ${summaryIndex}, got ${this.#summaryIndex}`);
    this.#summaryIndex = summaryIndex;
  }

  summaryPartInjectSpacer() {
    if (!this.#summaryAddSpacer) return false;
    this.#summaryAddSpacer = false;
    return true;
  }


  // State tracking

  markHasFunctionCalls() {
    this.#hasFunctionCalls = true;
  }

  get hasFunctionCalls() {
    return this.#hasFunctionCalls;
  }

  markResponseSealed() {
    this.#responseSealed = true;
  }

  get responseSealed() {
    return this.#responseSealed;
  }

  keepPendingError(pending: TPendingError) {
    this.#pendingError = pending;
  }

  /** The kept 'error', once: the verdict merges it or drops it, the end of the read states it */
  takePendingError(): TPendingError | undefined {
    const pending = this.#pendingError;
    this.#pendingError = undefined;
    return pending;
  }


  // Hosted tool config capture

  captureHostedToolConfigs(tools: TResponse['tools']) {
    this.#imageGenToolCfg = _findImageGenToolCfg(tools);
  }

  get imageGenToolCfg() {
    return this.#imageGenToolCfg;
  }

}


/**
 * OpenAI Responses API Streaming Parser
 *
 * @param rspVendor the Responses vendor (AixWire_Vendors.RSP_VENDORS) - tags the reasoning continuity handle so it round-trips back
 *   to the SAME provider. The OpenAI Responses wire format is shared with xAI and Meta, but the encrypted_content blob
 *   and the rs_... id are vendor-server-private (different keys, different state). Mixing them produces
 *   "Item with id rs_... not found" or worse silent corruption.
 */
export function createOpenAIResponsesEventParser(rspVendor: AixWire_Vendors.RspVendor): ChatGenerateParseFunction {

  const R = new ResponseParserStateMachine();

  // [xAI] grok-4.6 leaks internal citation directives into web_search answer text - strip them (see xai.transform-citationsLeak.ts)
  const xaiCitationsFilter = rspVendor === 'xai' ? new XAIDefectiveCitationsFilter() : undefined;

  const parse: ChatGenerateParseFunction = function(pt: IParticleTransmitter, eventData: string, _eventName?: string, context?: ChatGenerateParseContext) {

    // throws on malformed event data
    const chunkData = JSON.parse(eventData);

    const parsed = OpenAIWire_API_Responses.StreamingEvent_schema.safeParse(chunkData);
    if (!parsed.success) {
      // An event type the union does not list is an unknown value (skipped in production), not a malformed event:
      // [ChatGPT-backed relays, 2026-11] 'response.metadata' carries moderation flags between the events of the API
      const [issue] = parsed.error.issues;
      if (issue.code !== 'invalid_union' || issue.path[0] !== 'type') throw parsed.error;
      R.validateSequenceNumber(typeof chunkData?.sequence_number === 'number' ? chunkData.sequence_number : undefined);
      aixResilientUnknownValue('OpenAI-Responses', 'eventType', chunkData?.type);
      return;
    }
    const event = parsed.data;
    const eventType = event?.type;

    // Validations
    R.validateSequenceNumber(event.sequence_number);
    R.validateExpectedEventType(eventType);

    // Debugging: show the sequence of events
    OPENAI_RESPONSES_DEBUG_EVENT_SEQUENCE && console.log(`response ${R.responseId}: ${eventType}\n`);

    switch (eventType) {

      // level 1. Lifecycle events

      // 1.0. Request queued (background/async or under load) - response.created will follow
      case 'response.queued':
        R.setResponse(eventType, event.response);
        break;

      // 1.1. First event, with the response substrate
      case 'response.created':

        /* This response has the following worth noting:
         * - .id = 'resp_12345'
         *
         * Values set by the API even if unset in the request:
         * - .model = 'model-real-name'
         * - .temperature = 1
         * - .top_p = 1
         * - .tool_choice = 'auto', .tools = []
         * - .truncation = 'disabled'
         *
         * Not useful, still set:
         * - .text = { format: { type: 'text' } }
         * - .usage = null
         * - .metadata = {}
         */
        R.setResponse(eventType, event.response);

        // -> Model
        if (event.response.model) pt.setModelName(event.response.model);

        // -> Upstream Handle (for remote control: resume, cancel, delete)
        // Implementation NOTE: we won't uproll sequence numbers for partial resumes - we'll just download the full response
        if (event.response.store && event.response.id)
          pt.setUpstreamHandle(event.response.id, 'vnd.oai.responses' /*, event.sequence_number - commented, unused for now */);

        // -> Hosted tool configs: cache for per-event enrichment (e.g. image generation progress)
        R.captureHostedToolConfigs(event.response.tools);

        // TODO: [FUTURE] Accumulate in DMessage.sessionMetadata:
        //   pt.setSessionMetadata('openai.response.id', response.id)
        //   pt.setSessionMetadata('openai.response.expiresAt', response.expires_at)
        // Request builder will find latest values and enable reconnection/continuation.

        // -> TODO: Generation Details:
        //    .created_at, .truncation, .temperature, .top_p, .tool_choice, tool count, text output type
        break;

      case 'response.in_progress':
        // NO CHANGES expected, since 'response.created'
        R.setResponse(eventType, event.response);
        break;

      case 'response.completed':
        R.setResponse(eventType, event.response);

        // -> Status: determine stop reason based on streamed content; an 'error' kept before this verdict is dropped: the answer stands (#1288)
        R.takePendingError();
        pt.setTokenStopReason(R.hasFunctionCalls ? 'ok-tool_invocations' : 'ok');

        // -> Output
        // TODO: verify that we correctly captured all the outputs?

        // -> Metrics: timing always, tokens only when the usage block carries them (#1149)
        pt.updateMetrics(_fromResponseMetrics(event.response, R.parserCreationTimestamp, R.timeToFirstEvent));

        // -> Notices: the reasoning the API removed from our request (known at the end of a stream only)
        _sendInputTransformations(pt, event.response.input_transformations);

        // -> End of the response
        R.markResponseSealed();
        pt.setDialectEnded('done-dialect'); // OpenAI Responses: 'response.completed'
        break;

      case 'response.failed': {
        R.setResponse(eventType, event.response);
        if (R.responseSealed) break; // already terminated (e.g. by a no-text 'error' event) - this is a trailing echo
        R.markResponseSealed();

        // -> Metrics: timing always, even on failure (#1149; wrapped-failed responses carry usage: null)
        pt.updateMetrics(_fromResponseMetrics(event.response, R.parserCreationTimestamp, R.timeToFirstEvent));

        // the 'error' event kept for this verdict (#1288): merged into the failure, or dropped with the answer that stands
        const pendingError = R.takePendingError()?.issue;

        // #1149 salvage: completed message + streamed text -> success (see _isSalvageableFailedOutput)
        const failedError = event.response.error;
        if (R.hasEmittedText && _isSalvageableFailedOutput(event.response.output)) {
          console.warn(`[DEV] AIX: OpenAI Responses: response.failed but message already completed - treating as a soft success: ${failedError?.message || 'no error details'}`);
          pt.setTokenStopReason(R.hasFunctionCalls ? 'ok-tool_invocations' : 'ok');
          pt.setDialectEnded('done-dialect');
          break;
        }

        // Genuine failure: retry if transient (the kept mid-stream 'error' lands here when the message didn't complete), else surface the error
        // the retry gate and the log level read { code, message } only: 'type' is a fact of the issue, not a retry trigger
        const failedClass = { code: failedError?.code, message: failedError?.message };
        const failedRetryHttpStatus = openAITransientErrorToHttpStatus(failedClass);
        if (failedRetryHttpStatus && context?.hasRetriesForHttpStatus(failedRetryHttpStatus, failedError?.code ?? undefined))
          throw new OperationRetrySignal(`${safeErrorString(failedError?.code) || 'Error'}: ${safeErrorString(failedError?.message) || 'unknown.'}`, { causeHttp: failedRetryHttpStatus, causeConn: failedError?.code ?? undefined });

        pt.setTokenStopReason('cg-issue');
        pt.addDialectIssue(_withPendingError(failedError, pendingError), openAIUpstreamErrorLogLevel(failedClass));
        pt.setDialectEnded('issue-dialect');
        break;
      }

      case 'response.incomplete':
        R.setResponse(eventType, event.response);
        R.markResponseSealed();

        // -> Metrics: timing always, tokens when the usage block carries them (#1149)
        pt.updateMetrics(_fromResponseMetrics(event.response, R.parserCreationTimestamp, R.timeToFirstEvent));

        // -> Notices: the reasoning the API removed from our request
        _sendInputTransformations(pt, event.response.input_transformations);

        // -> Status: the reason decides how the client renders the cut (#1208: never as a clean finish). An 'error' kept
        //    before it is dropped: this verdict replaces it
        R.takePendingError();
        const incompleteReason = event.response.incomplete_details?.reason;
        if (incompleteReason === 'max_output_tokens')
          pt.setTokenStopReason('out-of-tokens');
        else if (incompleteReason === 'content_filter') {
          pt.setTokenStopReason('filter-content');
          pt.addDialectIssue({ code: 'model-filter', causeCode: incompleteReason });
        } else {
          pt.setTokenStopReason('cg-issue');
          pt.addDialectIssue(_issueFromIncompleteReason(incompleteReason), 'srv-warn');
          pt.setDialectEnded('issue-dialect');
        }
        break;


      // level 2: Output Item events - in our implementation we let them set an index to compare against

      case 'response.output_item.added':
        // Forward-compat: an item type this build does not list (a vendor adds them with a feature) is reported and skipped,
        // with the events of its own, which are unknown event types; development throws here
        if (!OpenAIWire_Responses_Items.isKnownOutputItem(event.item)) {
          R.outputItemSkip(event.output_index);
          aixResilientUnknownValue('OpenAI-Responses', 'outputItemType', event.item.type);
          break;
        }

        // expected the beginning of a new output item
        // BLANK item expected, of type 'message', 'reasoning' or 'function_call'
        R.outputItemEnter(eventType, event.output_index, event.item.type);

        // [gpt-5.4+] message phase ('commentary' vs 'final_answer') is known at item-open, before the first
        // text delta: forward it now so the client breaks + tags the upcoming text fragment
        if (event.item.type === 'message') {
          const messagePhase = event.item.phase;
          if (messagePhase === 'commentary' || messagePhase === 'final_answer')
            pt.sendSetVendorState({ p: 'svs', vendor: rspVendor, state: { messagePhase } });
        }
        break;

      case 'response.output_item.done':
        // Forward-compat: unknown item types were reported when added - nothing to finalize
        if (!OpenAIWire_Responses_Items.isKnownOutputItem(event.item)) {
          R.outputItemSkip(event.output_index);
          break;
        }

        R.outputItemExit(eventType, event.output_index, event.item.type);

        // FULL ITEM parse
        const doneItem = event.item;
        const doneItemType = doneItem.type;
        switch (doneItemType) {
          case 'message':
            // already parsed incrementally
            break;

          case 'reasoning':
            // Reasoning Text already streamed via response.reasoning_summary_text.delta;
            // capture the continuity handle (encrypted_content + id) for stateless multi-turn round-tripping.
            // NOTE: the authoritative encrypted_content arrives on .done (differs from the earlier .added event).
            const { id: reasoningId, encrypted_content: reasoningEC } = doneItem;

            // Capture ONLY when BOTH encrypted_content AND id are present (the canonical reasoning item shape).
            // - id-only: refers to server state we don't keep in stateless mode (store: false, our default) -> 404 next turn
            // - EC-only: a "torn" handle that breaks future stateful flows and possible id<->EC integrity checks
            // - neither: nothing to round-trip
            // [DEV] surface divergences from this contract
            if (!reasoningId && !reasoningEC)
              console.warn(`[DEV] AIX: ${rspVendor} Responses: reasoning item done with neither id nor encrypted_content - no continuity handle captured for this turn`, { doneItem });
            else if (!reasoningEC)
              console.log(`[DEV] AIX: ${rspVendor} Responses: reasoning item done has id but no encrypted_content - dropping handle (stateless round-trip requires include:['reasoning.encrypted_content'] on the request)`);
            else if (!reasoningId)
              console.log(`[DEV] AIX: ${rspVendor} Responses: reasoning item done has encrypted_content but no id - dropping handle (incomplete reasoning item from upstream)`);

            if (reasoningEC && reasoningId) {
              // Defensive: ensure an ma fragment exists as the attach target for the svs particle below.
              pt.appendReasoningText('');
              pt.sendSetVendorState({
                p: 'svs',
                vendor: rspVendor,
                state: {
                  reasoningItem: {
                    id: reasoningId,
                    encryptedContent: reasoningEC,
                  },
                },
              });
            }
            break;

          case 'function_call':
            // -> FC: we parse function calls in full, for convenience
            const {
              // id: fcId,
              call_id: fcCallId,
              arguments: fcArguments,
              name: fcName,
            } = doneItem;
            pt.startFunctionCallInvocation(fcCallId, fcName, 'incr_str', fcArguments);
            R.markHasFunctionCalls();
            break;

          // --- Hosted Tools Outputs ---

          case 'web_search_call':
            // -> WSC: process completed web search - NO TEXT MESSAGES, use fragments instead
            _forwardDoneWebSearchCallItem(pt, doneItem, doneItem.id);
            break;

          case 'image_generation_call':
            _hostedToolWishlistHint('image_generation');
            // -> IGC: process completed image generation using 'ii' particle for inline images
            const { id: igId, result: igResult, revised_prompt: igRevisedPrompt } = doneItem;
            if (!igResult) {
              _forwardFailedImageGenerationCallItem(pt, doneItem);
              break;
            }
            const igDoneText = !igRevisedPrompt?.length ? 'Image generated'
              : `Generated: "${igRevisedPrompt.length > 100 ? igRevisedPrompt.slice(0, 100) + '...' : igRevisedPrompt}"`;
            pt.sendOperationState('gen-image', igDoneText, { opId: igId, state: 'done' });
            // Create inline image with base64 data
            pt.appendImageInline(
              _imageGenerationMimeType(doneItem), // infer from output_format echoed in the item
              igResult,
              igRevisedPrompt || 'Generated image',
              R.imageGenToolCfg?.model || R.responseModel || AIX_OAI_DEFAULT_IMAGE_GEN_MODEL, // generator: the cached tool config, else the responding model ([Meta AI] muse-image-1.0 echoes no tools), else the OpenAI default
              igRevisedPrompt || '', // prompt used
            );
            break;

          case 'code_interpreter_call':
            // -> CIC: process completed code interpreter call (xAI/OpenAI)
            _forwardDoneCodeInterpreterCallItem(pt, doneItem);
            break;

          case 'custom_tool_call':
            // -> CTC: notify about the custom tool call completion and its input
            _forwardDoneCustomToolCallItem(pt, doneItem, doneItem.id);
            break;

          // --- Persistent reasoning timing items ---

          case 'reasoning_deadline':
            _forwardReasoningDeadlineItem(pt, doneItem);
            break;

          case 'current_time_reminder':
          case 'clock_call':
          case 'clock_call_output':
            // the model's own time keeping: nothing to show, and a replay does not need them
            break;

          default:
            const _exhaustiveCheck: never = doneItemType;
            // noinspection FallThroughInSwitchStatementJS
            // case 'file_search_call': // OpenAI vector store - not implemented
            // case 'mcp_call':
            // TODO: Implement these when types are properly integrated
            aixResilientUnknownValue('OpenAI-Responses', `outputItemType:${doneItemType}`, doneItem);
            break;
        }

        // signal the end of the item
        pt.endMessagePart();
        break;


      // level 3: Output Items have multiple Parts

      // 3.1. Message Items: 'output_text' and 'refusal' parts

      case 'response.content_part.added':
        R.contentPartEnter(eventType, event.output_index, event.content_index);
        R.expectEvents(['response.output_text.delta', 'response.output_text.done', 'response.output_text_annotation.added', 'response.output_text.annotation.added', 'response.content_part.done']);
        // nothing else to do, the part is likely empty, and we will incrementally parse it
        break;

      case 'response.content_part.done':
        R.contentPartExit(eventType, event.output_index, event.content_index);
        R.expectEvents(undefined);
        pt.endMessagePart();
        break;

      // 3.2. Summary Items: 'summary_text' parts

      case 'response.reasoning_summary_part.added':
        R.summaryPartEnter(eventType, event.output_index, event.summary_index);
        R.expectEvents(['response.reasoning_summary_text.delta', 'response.reasoning_summary_text.done', 'response.reasoning_summary_part.done', 'response.reasoning_summary_part.added' /* parts can re-open without a .done in between - see summaryPartEnter */]);
        // nothing else to do, the part is likely empty, and we will incrementally parse it
        break;

      case 'response.reasoning_summary_part.done':
        R.summaryPartExit(eventType, event.output_index, event.summary_index);
        R.expectEvents(undefined);
        // nothing to do here, as we parsed the content incrementally already
        break;


      // level 4: Content Part sub-events (shall ensure this is within their added-done, to avoid out of sequence)

      // 4.1 - Content Items

      case 'response.output_text.delta':
        R.contentPartVisit(eventType, event.output_index, event.content_index);
        // .delta: -> append the text content
        if (!xaiCitationsFilter) {
          pt.appendText(R.contentPartInjectSpacer() ? OPENAI_RESPONSES_SAME_PART_SPACER + event.delta : event.delta);
          if (event.delta) R.hasEmittedText = true;
        } else {
          // [xAI] strip leaked citation directives, holding back text only while a marker could still be forming
          const filteredDelta = xaiCitationsFilter.streamingDelta(event.delta);
          if (filteredDelta) {
            pt.appendText(R.contentPartInjectSpacer() ? OPENAI_RESPONSES_SAME_PART_SPACER + filteredDelta : filteredDelta);
            R.hasEmittedText = true;
          }
        }
        break;

      case 'response.output_text.done':
        if (event.content_index !== undefined) // not sent by some relays: no index to check
          R.contentPartVisit(eventType, event.output_index, event.content_index);
        // .text: ignore finalized content, we already transmitted all partials
        // [xAI] release any non-marker text held back by the citations-leak filter
        const heldTail = xaiCitationsFilter?.flush();
        if (heldTail) {
          pt.appendText(R.contentPartInjectSpacer() ? OPENAI_RESPONSES_SAME_PART_SPACER + heldTail : heldTail);
          R.hasEmittedText = true;
        }
        break;

      case 'response.output_text.annotation.added': // NEW, CORRECT
      case 'response.output_text_annotation.added': // OLD, for backwards compatibility
        R.contentPartVisit(eventType, event.output_index, event.content_index);
        _forwardTextAnnotation(pt, event.annotation);
        break;

      // The following 2 are speculative implementations

      case 'response.reasoning_text.delta':
        R.contentPartVisit(eventType, event.output_index, event.content_index);
        // FIXME: implement this, if it shows up
        console.log(`[DEV] AIX: OpenAI Responses: ignoring reasoning_text.delta event:`, event);
        // pt.appendReasoningText(event.delta);
        break;

      case 'response.reasoning_text.done':
        R.contentPartVisit(eventType, event.output_index, event.content_index);
        // Text already sent incrementally
        // FIXME: implement this, if it shows up
        console.log(`[DEV] AIX: OpenAI Responses: ignoring reasoning_text.done event:`, event);
        break;

      case 'response.refusal.delta':
      case 'response.refusal.done':
        R.contentPartVisit(eventType, event.output_index, event.content_index);
        // .delta: ignore refusal string piece for now
        // .refusal: ignore finalized refusal, we already transmitted all partials
        // FIXME: implement this, if it shows up
        console.log(`[DEV] AIX: OpenAI Responses: ignoring refusal event: ${eventType}`, event);
        break;

      // 4.2 - Reasoning Items

      case 'response.reasoning_summary_text.delta':
        R.summaryPartVisit(eventType, event.output_index, event.summary_index);
        // .delta: -> append the reasoning content
        pt.appendReasoningText(R.summaryPartInjectSpacer() ? OPENAI_RESPONSES_SAME_PART_SPACER + event.delta : event.delta);
        break;

      case 'response.reasoning_summary_text.done':
        R.summaryPartVisit(eventType, event.output_index, event.summary_index);
        // .text: ignore finalized content, we already transmitted all partials
        break;

      // 4.3 - Function Calls

      case 'response.function_call_arguments.delta':
      case 'response.function_call_arguments.done':
        R.outputItemVisit(eventType, event.output_index, 'function_call');
        // .delta: we parse this at the end
        // .done: we parse this at the end
        break;

      // --- Hosted Tool Call Events ---

      // 4.x - Web Search Call Events
      // Flow: in_progress (unique start) -> searching (can be multiple) -> completed
      // NOTE: We use placeholder signals instead of text to avoid cluttering the response

      case 'response.web_search_call.in_progress':
        R.outputItemVisit(eventType, event.output_index, 'web_search_call');
        pt.sendOperationState('search-web', 'Searching the web...', { opId: event.item_id });
        break;

      case 'response.web_search_call.searching':
        R.outputItemVisit(eventType, event.output_index, 'web_search_call');
        // Nothing to do here: a duplicate of 'in_progress' with the same (empty) content
        break;

      case 'response.web_search_call.completed':
        R.outputItemVisit(eventType, event.output_index, 'web_search_call');
        pt.sendOperationState('search-web', 'Search completed', { opId: event.item_id, state: 'done' });
        // -> Actual web_search_call results are handled in response.output_item.done
        break;

      // 4.x Image Generation Call Events
      // Flow: in_progress -> generating -> [partial_image]* -> completed
      // NOTE: We use placeholder signals for progress, final image handled in output_item.done

      case 'response.image_generation_call.in_progress':
        R.outputItemVisit(eventType, event.output_index, 'image_generation_call');
        pt.sendOperationState('gen-image', `Generating image${_prettyImageGenConfigSuffix(R.imageGenToolCfg)}...`, { opId: event.item_id });
        break;

      case 'response.image_generation_call.generating':
        R.outputItemVisit(eventType, event.output_index, 'image_generation_call');
        // Duplicate of 'in_progress' with no new information
        break;

      case 'response.image_generation_call.partial_image':
        R.outputItemVisit(eventType, event.output_index, 'image_generation_call');
        // NOTE: We don't surface the partial image data yet (it would require a new particle type)
        // NOTE: Also for now we do not use the partial_image_index as a progress counter in the status text.
        // const piIndex = event.partial_image_index;
        // const piMax = R.imageGenToolCfg?.partial_images;
        // const piProgress = piMax ? `${piIndex + 1}/${piMax}` : `step ${piIndex + 1}`;
        // pt.sendOperationState('gen-image', `Generating image${_prettyImageGenConfigSuffix(R.imageGenToolCfg)}... (${piProgress})`, { opId: event.item_id });
        break;

      case 'response.image_generation_call.completed':
        R.outputItemVisit(eventType, event.output_index, 'image_generation_call');
        // NOTE: we defer the 'done' status to response.output_item.done, where we also have the revised_prompt for decoration;
        //       the semantics of the below would be better (to close the in_progress), but we assume that the response will come immediately after
        // pt.sendOperationState('gen-image', 'Image generated', { opId: event.item_id, state: 'done' });
        // -> Final image result is handled in response.output_item.done
        break;

      // 4.x Code Interpreter Call Events (xAI/OpenAI)
      // Flow: in_progress -> interpreting -> completed
      // NOTE: We use placeholder signals for progress, final result handled in output_item.done

      case 'response.code_interpreter_call.in_progress':
        R.outputItemVisit(eventType, event.output_index, 'code_interpreter_call');
        pt.sendOperationState('code-exec', 'Writing code...', { opId: event.item_id });
        break;

      case 'response.code_interpreter_call_code.delta':
        R.outputItemVisit(eventType, event.output_index, 'code_interpreter_call');
        // Do nothing - we do have the live code tokens {event.delta} being written, but we don't care to stream those
        // For now, just acknowledge - final code handled in output_item.done
        break;

      case 'response.code_interpreter_call_code.done':
        R.outputItemVisit(eventType, event.output_index, 'code_interpreter_call');
        // Code complete - final handling in output_item.done
        pt.sendOperationState('code-exec', `Written code: ${event.code?.length ? event.code.slice(0, 1024) : '...'}`, { opId: event.item_id });
        break;

      case 'response.code_interpreter_call.interpreting':
        R.outputItemVisit(eventType, event.output_index, 'code_interpreter_call');
        pt.sendOperationState('code-exec', 'Running code...', { opId: event.item_id });
        break;

      case 'response.code_interpreter_call.completed':
        R.outputItemVisit(eventType, event.output_index, 'code_interpreter_call');
        pt.sendOperationState('code-exec', 'Code executed', { opId: event.item_id, state: 'done' });
        // -> Final result is handled in response.output_item.done
        break;

      // 4.x - Custom Tool Call Events

      case 'response.custom_tool_call_input.delta':
        R.outputItemVisit(eventType, event.output_index, 'custom_tool_call');
        // Incremental input - just acknowledge, final input handled in output_item.done
        break;

      case 'response.custom_tool_call_input.done':
        R.outputItemVisit(eventType, event.output_index, 'custom_tool_call');
        // Input complete - final handling in output_item.done
        break;

      // 1.5 - Error

      case 'error': {
        // there are complexities related to parsing this type: the docs suggest a flat structure, but we see nested objects
        // see the explanation on OpenAIWire_API_Responses.ErrorEvent_schema

        const errorCode = safeErrorString(event.error?.type || event.error?.code || event.code) ?? undefined;
        const errorMessage = safeErrorString(event.error?.message || event?.message) ?? undefined;
        const errorParam = safeErrorString(event.error?.param || event?.param) ?? undefined;
        const errorText = `${errorCode || 'Error'}: ${errorMessage || 'unknown.'}${errorParam ? ` (param: ${errorParam})` : ''}`; // logs and the retry signal
        const errorIssue = _issueFromOpenAIError({
          type: event.error?.type, code: event.error?.code ?? event.code, message: event.error?.message || event.message,
          param: event.error?.param || event.param, headers: event.error?.headers,
        });

        // Trailing-error guard: if the response already reached a terminal state (completed/failed/incomplete),
        // an 'error' event arriving after is an upstream advisory (e.g. rate-limit headroom) and must NOT
        // override the prior termination - otherwise it flips the message to red and the Beam ray to 'error'.
        if (R.responseSealed) {
          console.warn(`[DEV] AIX: OpenAI Responses: trailing 'error' after sealed response - ignored: ${errorText}`);
          break;
        }

        // #1149 salvage candidate: text already streamed and this event carries no .output to check - keep the error
        // for the imminent 'response.failed' (see _isSalvageableFailedOutput), which repeats it: that verdict states it
        // merged, or drops it with the answer that stands. When the read ends first, onReadEnd states it (#1288)
        // [OpenAI, 2026-11-09, hypothesis: 'response.failed' follows every 'error' (observed, the order is undocumented), so a stream ending on 'error' is a cut connection or another host]
        if (OPENAI_RESPONSES_SALVAGE_FAILED && R.hasEmittedText) {
          console.warn(`[DEV] AIX: OpenAI Responses: mid-stream 'error' after text streamed - keeping it for the terminal event: ${errorText}`);
          R.keepPendingError({ issue: errorIssue, serverLog: openAIUpstreamErrorLogLevel({ code: event.error?.code ?? event.code, type: event.error?.type }) });
          pt.updateMetrics(_fromResponseMetrics(undefined, R.parserCreationTimestamp, R.timeToFirstEvent)); // timing, should no terminal event bring the rest
          break;
        }

        // Transient and retries left: unwind to the operation retrier (#1210)
        const retryHttpStatus = openAITransientErrorToHttpStatus(event.error ?? event);
        const retryUpstreamCode = [event.error?.code, event.code].find((c): c is string => typeof c === 'string'); // the machine code (errorText leads with the type, as OpenAI's own messages do)
        if (retryHttpStatus && context?.hasRetriesForHttpStatus(retryHttpStatus, retryUpstreamCode))
          throw new OperationRetrySignal(errorText, { causeHttp: retryHttpStatus, causeConn: retryUpstreamCode ?? errorCode });

        // Nothing to salvage - fail now (and seal, so the trailing 'response.failed' echo doesn't re-report)
        R.markResponseSealed();
        pt.updateMetrics(_fromResponseMetrics(undefined, R.parserCreationTimestamp, R.timeToFirstEvent)); // timing even on failure (#1149)
        pt.setTokenStopReason('cg-issue');
        pt.addDialectIssue(errorIssue, openAIUpstreamErrorLogLevel({ code: event.error?.code ?? event.code, type: event.error?.type }));
        pt.setDialectEnded('issue-dialect');
        break;
      }

      case 'keepalive':
        // [OpenAI, 2025-01-13] Keepalive events are sent periodically to keep the connection alive
        // Nothing to do here - just acknowledge the event by not erroring
        break;

      default:
        const _exhaustiveCheck: never = eventType;
        // noinspection FallThroughInSwitchStatementJS
        // case 'response.file_search_call.in_progress': // OpenAI vector store - not implemented
        // case 'response.file_search_call.searching': // OpenAI vector store - not implemented
        // case 'response.file_search_call.completed': // OpenAI vector store - not implemented
        // case 'response.code_interpreter_call.in_progress':
        // case 'response.code_interpreter_call.interpreting':
        // case 'response.code_interpreter_call.completed':
        // case 'response.code_interpreter_call_code.delta':
        // case 'response.code_interpreter_call_code.done':
        // case 'response.mcp_call.in_progress':
        // case 'response.mcp_call.completed':
        // case 'response.mcp_call.failed':
        // case 'response.mcp_call_arguments.delta':
        // case 'response.mcp_call_arguments.done':
        // case 'response.mcp_list_tools.in_progress':
        // case 'response.mcp_list_tools.completed':
        // case 'response.mcp_list_tools.failed':
        // case 'response.custom_tool_call_input.delta':
        // case 'response.custom_tool_call_input.done':
        // FIXME: if we're here, we prob needed to implement the part
        aixResilientUnknownValue('OpenAI-Responses', 'eventType', eventType);
        break;

    }
  };

  // #1288: the read ended before the verdict on a kept 'error' (a cut connection, another host): the error is the failure.
  // Two observations, both stated: what the vendor said, then how the stream ended - a close with no terminal event, which
  // this dialect always sends. After a read that threw, the kept error follows the read's own record, as a notice; after
  // an abort it is stated too. Neither gets the cutoff notice.
  parse.onReadEnd = (pt: IParticleTransmitter, closed: boolean) => {
    const pending = R.takePendingError();
    if (!pending) return;
    pt.addDialectIssue(pending.issue, pending.serverLog);
    if (closed)
      pt.addDialectIssue({ code: 'dispatch-cutoff', effect: 'notice' });
  };

  return parse;
}


/**
 * OpenAI Responses API Non-Streaming Parser
 *
 * @param rspVendor the Responses vendor (AixWire_Vendors.RSP_VENDORS) - see createOpenAIResponsesEventParser for the rationale on
 *   why each vendor gets its own _vnd namespace (different encryption keys + private item ids).
 */
export function createOpenAIResponseParserNS(rspVendor: AixWire_Vendors.RspVendor): ChatGenerateParseFunction {

  const parserCreationTimestamp = Date.now();

  return function(pt: IParticleTransmitter, eventData: string, _eventName?: string, context?: ChatGenerateParseContext) {

    // Throws on malformed event data
    const responseData = JSON.parse(eventData);

    // .error: transmits upstream errors pre-parsing (object wouldn't be valid)
    if (_forwardResponseErrorNS(responseData, pt, context)) {
      pt.updateMetrics({ dtAll: Date.now() - parserCreationTimestamp }); // timing even on failure (#1149)
      return;
    }

    // [OpenAI] possibly log the warnings to get more insights on the API
    if (responseData.warning)
      console.log('AIX: OpenAI-Response-NS warning:', responseData.warning);

    // full response parsing
    const response = OpenAIWire_API_Responses.Response_schema.parse(responseData);

    // -> Model
    if (response.model)
      pt.setModelName(response.model);

    // -> Hosted tool config capture (needed for enriching done-item particles with tool params the API does not echo per-item, e.g. image_generation.model)
    const imageGenToolCfg = _findImageGenToolCfg(response.tools);

    // -> Upstream Handle (for remote control: resume, cancel, delete)
    // NOTE: we don't do it for full responses, because they're supposed to be 'complete' - i.e. no 'background' execution

    // -> Metrics: timing always, tokens only when the usage block carries them (#1149)
    pt.updateMetrics(_fromResponseMetrics(response, parserCreationTimestamp, undefined));

    // -> Status

    // Determine stop reason based on output content and response status
    const hasFunctionCalls = response.output.some(item => item.type === 'function_call');
    let tokenStopReason: AixWire_Particles.GCTokenStopReason = hasFunctionCalls ? 'ok-tool_invocations' : 'ok';
    let stopIssue: ParticleDialectIssue | undefined; // what explains a filter or a failure: stated after the output, which it follows

    switch (response.status) {
      case 'completed':
        // expected: the response is complete
        break;

      case 'incomplete':
        // pedantic check (.incomplete_details)
        if (response.incomplete_details && typeof response.incomplete_details === 'object') {

          // override the stop reason: out of tokens, filtered, else an issue with the reason (#1208: never a clean finish)
          if (response.incomplete_details.reason === 'max_output_tokens')
            tokenStopReason = 'out-of-tokens';
          else if (response.incomplete_details.reason === 'content_filter') {
            tokenStopReason = 'filter-content';
            stopIssue = { code: 'model-filter', causeCode: response.incomplete_details.reason };
          } else {
            tokenStopReason = 'cg-issue';
            stopIssue = _issueFromIncompleteReason(response.incomplete_details.reason);
          }
          console.warn('[DEV] AIX: OpenAI-Response-NS response incomplete:', { incomplete_details: response.incomplete_details });

        } else {
          // unexpected: we don't expect to receive lifecycle-partial responses in the non-streaming mode
          console.warn('[DEV] AIX: OpenAI-Response-NS unexpected incomplete response details:', { response });
          // not sure what to parse if we get here?
        }
        break;

      case 'cancelled':
      case 'in_progress':
      case 'queued':
        // unexpected: we don't expect to receive lifecycle-partial responses in the non-streaming mode
        console.warn('[DEV] AIX: OpenAI-Response-NS unexpected response status:', { response });
        // not sure what to parse if we get here?
        break;

      case 'failed':
        // #1149 salvage: only fix the stop reason - the per-item loop below appends content regardless of
        // status (see _isSalvageableFailedOutput)
        if (_isSalvageableFailedOutput(response.output))
          console.warn('[DEV] AIX: OpenAI-Response-NS failed but message already completed - treating as a soft success:', { error: response.error });
        else {
          // reached when the body's error is not usable alone (see _forwardResponseErrorNS): explained from what it has
          tokenStopReason = 'cg-issue';
          stopIssue = _issueFromOpenAIError(response.error);
          console.warn('[DEV] AIX: OpenAI-Response-NS response failed:', { response });
        }
        break;

      default:
        const _exhaustiveCheck: never = response.status;
        aixResilientUnknownValue('OpenAI-Responses-NS', 'responseStatus', { status: response.status });
        break;
    }

    // -> Output[]
    for (const oItem of response.output) {

      // NOTE: we ignore the status field, as it's partial (only in message, not reasoning)
      //       and wrong (in 'message' items it still shows as 'in_progress' despite being
      //       done in the response)
      // pedantic check on status
      // switch (oItem.status) {
      //   case 'completed':
      //     break;
      //
      //   case 'in_progress':
      //   case 'incomplete':
      //     console.warn('[DEV] AIX: OpenAI-Response-NS unexpected output item status:', oItem.status);
      //     break;
      //
      //   default:
      //     console.warn('[DEV] AIX: OpenAI-Response-NS unexpected output item status:', oItem.status);
      //     break;
      // }

      // Forward-compat: skip the item types this build does not list
      if (!OpenAIWire_Responses_Items.isKnownOutputItem(oItem)) {
        aixResilientUnknownValue('OpenAI-Responses-NS', 'outputItemType', oItem.type);
        continue;
      }

      const oItemType = oItem.type;
      switch (oItemType) {

        // Reasoning contains all the reasoning summaries (if present)
        case 'reasoning':
          const {
            id: reasoningId,
            summary: reasoningSummary,
            encrypted_content: reasoningEC,
          } = oItem;

          // pedantic check
          if (!Array.isArray(reasoningSummary)) {
            console.warn('[DEV] AIX: OpenAI-Response-NS unexpected reasoning summary type:', { reasoningSummary });
            break;
          }

          // -> all reasoning Text summary items
          for (const item of reasoningSummary) {
            if (!item.text) {
              console.warn('[DEV] AIX: OpenAI-Response-NS unexpected reasoning summary item:', { item });
              continue;
            }
            pt.appendReasoningText(item.text);
          }

          // [DEV] surface cases that diverge from our continuity round-trip expectations (see streaming path for rationale)
          if (!reasoningId && !reasoningEC)
            console.warn(`[DEV] AIX: ${rspVendor}-Response-NS: reasoning item has neither id nor encrypted_content - no continuity handle captured for this turn`, { oItem });
          else if (!reasoningEC)
            console.log(`[DEV] AIX: ${rspVendor}-Response-NS: reasoning item has id but no encrypted_content - dropping handle (stateless round-trip requires include:['reasoning.encrypted_content'] on the request)`);
          else if (!reasoningId)
            console.log(`[DEV] AIX: ${rspVendor}-Response-NS: reasoning item has encrypted_content but no id - dropping handle (incomplete reasoning item from upstream)`);

          // Capture ONLY when both id and encryptedContent are present (canonical, complete handle).
          if (reasoningEC && reasoningId) {
            // Defensive: ensure an ma fragment exists as the attach target for the svs particle below (parity with the streaming path).
            pt.appendReasoningText('');
            pt.sendSetVendorState({
              p: 'svs',
              vendor: rspVendor,
              state: {
                reasoningItem: {
                  id: reasoningId,
                  encryptedContent: reasoningEC,
                },
              },
            });
          }
          break;

        // Message contains the main 'assistant' response
        case 'message':
          const {
            // id: messageId,
            content: messageContent,
            phase: messagePhase,
            // role: messageRole,
          } = oItem;

          // pedantic check
          if (!Array.isArray(messageContent)) {
            console.warn('[DEV] AIX: OpenAI-Response-NS unexpected message content type:', { messageContent });
            break;
          }

          // [gpt-5.4+] forward the message phase before the item's text (mirrors the streaming path)
          if (messagePhase === 'commentary' || messagePhase === 'final_answer')
            pt.sendSetVendorState({ p: 'svs', vendor: rspVendor, state: { messagePhase } });

          // Message
          for (const content of messageContent) {
            const contentType = content.type;
            switch (contentType) {
              case 'output_text':
                // [xAI] strip leaked citation directives (see xai.transform-citationsLeak.ts)
                pt.appendText(rspVendor === 'xai' ? stripXAIDefectiveCitations(content.text || '') : (content.text || ''));

                // -> URL Citations: Parse annotations if present
                if (content.annotations && Array.isArray(content.annotations))
                  content.annotations.forEach(annotation => _forwardTextAnnotation(pt, annotation));
                break;

              case 'refusal':
                // show in DEV as we don't know how this looks like
                console.log('[DEV] AIX: OpenAI-Response-NS refusal content:', { refusal: content });
                break;

              default:
                const _exhaustiveCheck: never = contentType;
                aixResilientUnknownValue('OpenAI-Responses-NS', 'contentType', contentType);
                break;
            }
          }

          break;

        case 'function_call':
          const {
            // id: fcId, // id of the output item, e.g. fc_019c99e62a11ec6b0168ee0346d24c819c89e4552b8400a7d9
            call_id: fcCallId, // important - e.g. call_Blezq5bnKl27mki3GJ3vIsKE
            arguments: fcArguments, // '{"name":"John", ...}'
            name: fcName, // e.g. propose_user_actions_for_attachments
          } = oItem;
          // -> FC: full function call
          pt.startFunctionCallInvocation(fcCallId, fcName, 'incr_str', fcArguments);
          pt.endMessagePart();
          break;

        // -- Hosted Tools Outputs --

        case 'web_search_call':
          // -> WSC: process completed web search - NO TEXT MESSAGES, use fragments instead
          _forwardDoneWebSearchCallItem(pt, oItem, oItem.id);
          pt.endMessagePart();
          break;

        case 'image_generation_call':
          _hostedToolWishlistHint('image_generation');
          // -> IGC: process completed image generation using 'ii' particle for inline images
          const { result: igResult, revised_prompt: igRevisedPrompt } = oItem;
          // Create inline image with base64 data
          if (igResult)
            pt.appendImageInline(
              _imageGenerationMimeType(oItem), // infer from output_format echoed in the item
              igResult,
              igRevisedPrompt || 'Generated image',
              imageGenToolCfg?.model || response.model || AIX_OAI_DEFAULT_IMAGE_GEN_MODEL, // generator: the echoed tools (the API does not echo the model per item), else the responding model ([Meta AI] muse-image-1.0 echoes no tools), else the OpenAI default
              igRevisedPrompt || '', // prompt used
            );
          else
            _forwardFailedImageGenerationCallItem(pt, oItem);
          pt.endMessagePart();
          break;

        case 'code_interpreter_call':
          // -> CIC: process completed code interpreter call (xAI/OpenAI)
          _forwardDoneCodeInterpreterCallItem(pt, oItem);
          pt.endMessagePart();
          break;

        case 'custom_tool_call':
          // -> CTC: notify about the custom tool call completion and its input
          _forwardDoneCustomToolCallItem(pt, oItem, oItem.id);
          pt.endMessagePart();
          break;

        case 'reasoning_deadline':
          _forwardReasoningDeadlineItem(pt, oItem);
          break;

        case 'current_time_reminder':
        case 'clock_call':
        case 'clock_call_output':
          break;

        default:
          const _exhaustiveCheck: never = oItemType;
          aixResilientUnknownValue('OpenAI-Responses-NS', 'outputItemType', oItemType);
          break;
      }

    } // .output[]

    // -> Notices: the reasoning the API removed from our request - after the output, where a stream has it
    _sendInputTransformations(pt, response.input_transformations);

    // Set the determined stop reason - after the output, which can still fail to parse
    pt.setTokenStopReason(tokenStopReason);
    if (stopIssue)
      pt.addDialectIssue(stopIssue, stopIssue.code === 'model-filter' ? false : 'srv-warn');

    // -> Status
    // .status: check for the status
    // if (response.status !== 'completed')
    //   console.warn('[DEV] AIX: OpenAI-Response-NS unexpected response status:', { status: response.status });

  };
}


/**
 * [OpenAI, 2026-12] Reasoning items of our request that the API did not give to the model, as one notice per reason: the
 * same notice as Anthropic's dropped thinking blocks (anthropic.parser.ts), with the cause normalized and the item ids
 * as the wire locations. Sent on every reply that has any, whatever the model: this is how a replay we got wrong shows
 * (kb/modules/LLM-openai-responses.md, "Reasoning continuity").
 */
function _sendInputTransformations(pt: IParticleTransmitter, transformations: TResponse['input_transformations']): void {
  const idsByReason = new Map<string, string[]>();
  for (const { type, action, reason, id } of transformations ?? []) {
    if (type !== 'reasoning' || action !== 'removed') {
      aixResilientUnknownValue('OpenAI-Responses', 'inputTransformation', `${type}/${action}`);
      continue;
    }
    const key = reason || 'unknown';
    idsByReason.set(key, [...(idsByReason.get(key) ?? []), id || '(no id)']);
  }
  for (const [reason, ids] of idsByReason) {
    // 'prefix-changed' is as unspecific as the vendor's reason: an item before the reasoning differs from what the API issued,
    // which is an edited or deleted message as much as an item we did not send back (a persistent reasoning deadline, say)
    const cause = reason === 'prefix_mismatch' ? 'prefix-changed' : reason === 'model_mismatch' ? 'model-switch' : reason === 'organization_mismatch' ? 'account-switch' : reason;
    const why = cause === 'prefix-changed' ? 'Reasoning reset' : cause === 'model-switch' ? 'Model changed' : cause === 'account-switch' ? 'Account changed' : cause;
    const because = cause === 'prefix-changed' ? 'OpenAI reuses reasoning only while everything sent before it is unchanged.'
      : cause === 'model-switch' ? 'OpenAI reuses reasoning only in the same model, or in a higher tier of its generation.'
        : cause === 'account-switch' ? 'OpenAI does not reuse reasoning across organizations.'
          : `OpenAI gave the reason \`${reason}\`.`;
    pt.appendVoidNotice({
      p: 'vnt', nt: 'input-transform', itt: 'thinking-dropped', cause, reason, paths: ids,
      text: `${why}: ignored ${ids.length === 1 ? '1 reasoning block' : `${ids.length} reasoning blocks`}`,
      detail: [`${because} The model answered from the messages alone.`, `Ignored items: ${ids.map(id => `\`${id}\``).join(', ')}`].join('\n\n'),
    });
  }
}

function _fromResponseMetrics(response: Pick<OpenAIWire_API_Responses.Response, 'model' | 'usage' | 'service_tier' | 'tool_usage' | 'output'> | undefined, parserCreationTimestamp: number, timeToFirstEvent: number | undefined): AixWire_Particles.CGSelectMetrics {
  const usage = response?.usage;

  // Time Metrics - measured locally (parser-creation -> now), independent of the upstream `usage` block.
  // Emitted UNCONDITIONALLY: long-running Responses models (o-series `-pro`, deep-research, background
  // polling) omit `usage` in their terminal event, so gating timing behind usage-presence would silently
  // discard the real run duration (`dtAll`) and the "Time:" row could never render (#1149, cf. #1143).
  const metricsUpdate: AixWire_Particles.CGSelectMetrics = {
    // dtInner: openAI is not reporting the time as seen by the servers
    dtAll: Date.now() - parserCreationTimestamp,
  };
  if (timeToFirstEvent !== undefined)
    metricsUpdate.dtStart = timeToFirstEvent;

  // Code executions: one code_interpreter_call item per sandbox run (OpenAI and xAI). OpenAI's usage carries no counter
  // (containers bill per session, not per run), so count the terminal output - also when the event omits usage (#1231)
  const nCodeExec = response?.output?.filter(item => item.type === 'code_interpreter_call').length ?? 0;
  if (nCodeExec > 0)
    metricsUpdate.nCodeExec = nCodeExec;

  // Page fetches: one web_search_call item with an 'open_page' action per page (find_in_page works on an opened page). Counted where the
  // search counter leaves them out: OpenAI's tool_usage counts 'search' actions only, while xAI's web_search_calls includes its page opens (#1283)
  const nWebFetch = !response?.tool_usage?.web_search ? 0
    : response.output?.filter(item => OpenAIWire_Responses_Items.isKnownOutputItem(item) && item.type === 'web_search_call' && item.action?.type === 'open_page').length ?? 0;
  if (nWebFetch > 0)
    metricsUpdate.nWebFetch = nWebFetch;

  // Token Metrics - only when the upstream usage block carries completion tokens
  if (usage?.output_tokens === undefined) {
    // Warn (dev) when usage is present but lacks completion tokens, so we may adjust for Non-OpenAI APIs
    if (usage)
      console.log('[DEV] AIX: OpenAI Responses missing completion tokens in usage', { usage });
    return metricsUpdate;
  }

  metricsUpdate.TIn = usage.input_tokens ?? undefined;
  metricsUpdate.TOut = usage.output_tokens;

  // Input Metrics

  // Input redistribution: Cache Read, Cache Write (input_tokens is inclusive of both)
  if (usage.input_tokens_details) {
    const TCacheRead = usage.input_tokens_details.cached_tokens;
    if (TCacheRead !== undefined && TCacheRead > 0) {
      metricsUpdate.TCacheRead = TCacheRead;
      if (metricsUpdate.TIn !== undefined)
        metricsUpdate.TIn -= TCacheRead;
    }
    // GPT-5.6+ written tokens (priced by cache.write)
    const TCacheWrite = usage.input_tokens_details.cache_write_tokens;
    if (TCacheWrite && TCacheWrite > 0) {
      metricsUpdate.TCacheWrite = TCacheWrite;
      if (metricsUpdate.TIn !== undefined)
        metricsUpdate.TIn -= TCacheWrite;
    }
  }

  // TODO Input redistribution: Audio tokens

  // Output Metrics

  // Output breakdown: Reasoning
  if (usage.output_tokens_details) {
    const details = usage.output_tokens_details || {};
    if (details.reasoning_tokens !== undefined)
      metricsUpdate.TOutR = usage.output_tokens_details.reasoning_tokens;
  }

  // TODO: Output breakdown: Audio

  // per-call server tools: web searches (OpenAI tool_usage, xAI web + X search)
  const webSearches = (response?.tool_usage?.web_search?.num_requests ?? 0)
    + (usage.server_side_tool_usage_details?.web_search_calls ?? 0)
    + (usage.server_side_tool_usage_details?.x_search_calls ?? 0);
  if (webSearches > 0)
    metricsUpdate.nWebSearch = webSearches;

  // [xAI] exact charge (1 tick = 1e-10 USD)
  if (typeof usage.cost_in_usd_ticks === 'number')
    metricsUpdate.$cReported = usdToCents(usage.cost_in_usd_ticks / 1e10);

  // served tier -> confirmed multiplier; unknown tiers stay on the parameter side
  const $xPrice = _priceMultiplierFromServiceTier(response?.service_tier, response?.model);
  if ($xPrice !== undefined)
    metricsUpdate.$xPrice = $xPrice;

  return metricsUpdate;
}

/**
 * The served side of the rates the request side reads from the model defs (`llmVndOaiServiceTier` spec `enumOverlayXPrice`
 * over the registry definition): change both together.
 * This is likely for 'this point in time' pricing.
 * Keep this in sync when updating OpenAI models.
 * TODO: drop the model-id branches and let the parameter side price served Fast/Ultrafast - needs a ruling: a project whose
 *       default tier is priority would then price at 1x, unless the wire echoes the served tier name for the client to rate.
 */
function _priceMultiplierFromServiceTier(serviceTier: string | null | undefined, modelId: string | undefined): number | undefined {
  switch (serviceTier) {
    case 'default':
      return 1;
    case 'flex':
      return 0.5;
    case 'priority':
    case 'fast':
      // 2x on every model exposing llmVndOaiServiceTier, except GPT-5.5 at 2.5x (Fast $12.50/$75 vs Standard $5/$30)
      return modelId?.startsWith('gpt-5.5') ? 2.5 : 2;
    case 'ultrafast':
      // [2026-09-29] 6x on every token class, both context tiers (GPT-6 Astra: $60/$6/$75/$300 vs Standard $10/$1/$12.50/$50)
      // GPT-6.2: 3x through 2027-02-28, 6x from 2027-03-01 (TODO: drop the branch then)
      return modelId?.startsWith('gpt-6.2') ? 3 : 6;
    default: // 'auto', absent
      return undefined;
  }
}

/**
 * If there's an error in the pre-decoded message, push it down to the particle transmitter.
 */
function _forwardResponseErrorNS(parsedData: any, pt: IParticleTransmitter, context?: ChatGenerateParseContext) {

  // operate on .error
  if (!parsedData || !parsedData.error) return false;
  const { error } = parsedData;

  // require .message/.code to consider this a valid error object
  if (!(typeof error === 'object') || !('message' in error) || !('code' in error)) {
    console.log('[DEV] AIX: OpenAI-Responses-dispatch ignored error:', { error });
    return false;
  }

  // #1149 salvage: a full 'failed' Response with a completed message is not a bare error envelope - let
  // the normal parse path append its content and set the stop reason (see _isSalvageableFailedOutput);
  // without this, the early exit here would discard the entire completed answer
  if (Array.isArray(parsedData.output) && _isSalvageableFailedOutput(parsedData.output))
    return false;

  // Transient and retries left: unwind to the operation retrier (#1210)
  const retryHttpStatus = openAITransientErrorToHttpStatus(error);
  const retryUpstreamCode = typeof error.code === 'string' ? error.code : undefined;
  if (retryHttpStatus && context?.hasRetriesForHttpStatus(retryHttpStatus, retryUpstreamCode))
    throw new OperationRetrySignal(safeErrorString(error) || 'unknown.', { causeHttp: retryHttpStatus, causeConn: retryUpstreamCode });

  pt.addDialectIssue(_issueFromOpenAIError(error), openAIUpstreamErrorLogLevel(error));
  pt.setDialectEnded('issue-dialect');
  return true;
}

const _RESPONSE_FAILED_TEXT = 'The response failed.';

/** The facts of a `service-error` */
type TServiceErrorFacts = Pick<ParticleDialectIssue, 'text' | 'detail' | 'causeCode' | 'retryAfterMs'>;

type TPendingError = { issue: TServiceErrorFacts, serverLog: ParticleServerLogLevel };

/**
 * An OpenAI error object (the 'error' event, 'response.failed', a non-streaming body) as an issue: the message is the
 * text, the code the `causeCode` (when the code is missing or the placeholder 'unknown': a numeric code, else the type, as in the
 * Chat Completions parser), the other fields the detail, and the wait from the headers the service copies into it.
 */
function _issueFromOpenAIError(error: TOpenAIErrorObject | null | undefined): TServiceErrorFacts {
  const code = error?.code === 'unknown' ? undefined : error?.code;
  const numericCode = typeof code === 'number' ? String(code) : undefined;
  const type = _errorWord(error?.type), param = _errorWord(error?.param), message = _errorWord(error?.message);
  // a message that is not a string (a compatible host's object) is still the vendor's words: kept in the detail, flattened
  const otherMessage = !message && error?.message ? safeErrorString(error.message)?.replace(/\s+/g, ' ').trim() : undefined;
  const causeCode = _openAIErrorCode(error) ?? numericCode ?? type;
  const detail = [
    type && type !== causeCode && `type: ${type}`,
    numericCode && numericCode !== causeCode && `code: ${numericCode}`,
    param && `param: ${param}`,
    otherMessage && `message: ${otherMessage}`,
  ].filter(Boolean).join(', ');
  const retryAfterMs = _retryAfterMsFromHeaders(error?.headers);
  return {
    text: message ?? _RESPONSE_FAILED_TEXT,
    ...(causeCode && { causeCode }),
    ...(detail && { detail }),
    ...(retryAfterMs !== undefined && { retryAfterMs }),
  };
}

/**
 * #1288: the verdict on a kept 'error' event is one issue. The event's words win, as the verdict may say less ('unknown').
 * `causeCode` keeps the most specific code across both: the verdict's real code beats the event's only when the event's
 * may be a coarse type (the kept facts do not say which it is); the details join, without repeats.
 */
function _withPendingError(verdictError: TOpenAIErrorObject | null | undefined, pending: TServiceErrorFacts | undefined): TServiceErrorFacts {
  const verdict = _issueFromOpenAIError(verdictError);
  if (!pending) return verdict;
  const causeCode = (_openAIErrorCode(verdictError) ? verdict.causeCode : pending.causeCode) ?? verdict.causeCode;
  const detail = [...new Set([pending.detail, verdict.detail].flatMap(d => d ? d.split(', ') : []))].join(', ');
  const retryAfterMs = pending.retryAfterMs ?? verdict.retryAfterMs;
  return {
    text: pending.text !== _RESPONSE_FAILED_TEXT ? pending.text : verdict.text,
    ...(causeCode && { causeCode }),
    ...(detail && { detail }),
    ...(retryAfterMs !== undefined && { retryAfterMs }),
  };
}

/** The error objects OpenAI sends: the 'error' event, 'response.failed', a non-streaming body (raw, unvalidated) */
type TOpenAIErrorObject = { type?: unknown, code?: unknown, message?: unknown, param?: unknown, headers?: unknown };

/** The vendor's machine code: a string other than the placeholder 'unknown' */
function _openAIErrorCode(error: TOpenAIErrorObject | null | undefined): string | undefined {
  return error?.code === 'unknown' ? undefined : _errorWord(error?.code);
}

function _errorWord(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** An incomplete response for a reason no stop reason states: the reason is all the service says */
function _issueFromIncompleteReason(reason: string | undefined): TServiceErrorFacts {
  return { text: 'The response is incomplete.', ...(reason && { causeCode: reason, detail: `reason: ${reason}` }) };
}

/** The wait asked for in the headers copied into an error: 'retry-after-ms', else 'retry-after' in seconds */
function _retryAfterMsFromHeaders(headers: unknown): number | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const { 'retry-after-ms': ms, 'retry-after': seconds } = headers as Record<string, unknown>;
  const toNumber = (value: unknown) => typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  const waitMs = Number.isFinite(toNumber(ms)) ? toNumber(ms) : toNumber(seconds) * 1000;
  return Number.isFinite(waitMs) && waitMs >= 0 ? Math.round(waitMs) : undefined;
}

/**
 * Processes annotation and sends it to the particle transmitter.
 * Currently handles 'url_citation' type annotations.
 *
 * IMPORTANT: These are HIGH-QUALITY citations (2-3 per response) that were actually
 * used in generating the response. Different from bulk web search sources (20+ results).
 */
function _forwardTextAnnotation(pt: IParticleTransmitter, annotation: Exclude<Extract<NonNullable<Extract<OpenAIWire_API_Responses.Response['output'][number], { type: 'message' }>['content']>[number], { type: 'output_text' }>['annotations'], undefined>[number]): void {
  switch (annotation?.type) {
    case 'url_citation':
      pt.appendUrlCitation(
        annotation.title || annotation.url || '',
        annotation.url,
        undefined, // no citation number: the annotation's position is not one, and the UI would print it as [n]
        annotation.start_index,
        annotation.end_index,
        (annotation as any)?.text || undefined,
      );
      break;

    case 'container_file_citation':
      // Code-interpreter-generated file (e.g. a PDF the model created): emit a hosted resource so the UI
      // renders a real download chip backed by /v1/containers/.../files/.../content. Mirrors Anthropic's vnd.ant.file.
      pt.appendHostedResource({
        p: 'hres',
        kind: 'vnd.oai.container_file',
        fileId: annotation.file_id,
        containerId: annotation.container_id,
        ...(annotation.filename ? { filename: annotation.filename } : {}),
      });
      break;

    default:
      const _exhaustiveCheck: never = annotation;
      // fallthrough
    case 'file_citation':
    case 'file_path':
      // file_search / vector-store file references - not surfaced yet
      console.log(`[DEV] AIX: OpenAI-Responses - Unhandled annotation:`, { annotation });
      break;
  }
}

/**
 * Builds a concise " (model · size · quality · format)" suffix from the image-gen tool
 * config captured at response.created, so in-flight status messages carry real info
 * instead of a generic "Generating image...".
 */
function _prettyImageGenConfigSuffix(cfg: TImageGenToolCfg | undefined): string {
  if (!cfg) return '';
  const parts: string[] = [];
  if (cfg.model) parts.push(cfg.model);
  if (cfg.size && cfg.size !== 'auto') parts.push(cfg.size);
  if (cfg.quality && cfg.quality !== 'auto') parts.push(cfg.quality);
  if (cfg.output_format) parts.push(cfg.output_format);
  if (cfg.background && cfg.background !== 'auto') parts.push(cfg.background);
  return parts.length ? ` (${parts.join(' · ')})` : '';
}

/**
 * Infers the mime type from the image_generation_call output item's output_format field.
 * The API echoes the output_format in the done item (e.g. 'png', 'webp', 'jpeg').
 * [Meta AI] muse-image-1.0 echoes no output_format (and defaults to webp): sniff the base64 magic instead.
 */
function _imageGenerationMimeType(item: { output_format?: string | null, result?: string | null }): string {
  switch (item?.output_format) {
    case 'webp':
      return 'image/webp';
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case null:
    case undefined:
      // no output_format: sniffed below
      break;
  }
  const b64Head = item?.result?.slice(0, 5) ?? '';
  if (b64Head.startsWith('UklGR')) return 'image/webp'; // 'RIFF....WEBP'
  if (b64Head.startsWith('/9j/')) return 'image/jpeg'; // 0xFF 0xD8 0xFF
  return 'image/png'; // 'iVBOR' (0x89 'PNG'), and the OpenAI default
}

/**
 * Closes the image operation in the error state, for a done image_generation_call without an image:
 * status 'failed' (OpenAI: error { code, message }, e.g. a moderation block), or no result.
 * Also leaves an issue where the image would be: the response goes on (the model usually explains in text),
 * and the next request carries the issue to the model as text.
 */
function _forwardFailedImageGenerationCallItem(pt: IParticleTransmitter, item: Extract<TOutputItem, { type: 'image_generation_call' }>): void {
  if (item.status !== 'failed')
    console.warn('[DEV] AIX: OpenAI Responses: image_generation_call done without result:', item);
  const failedText = item.error?.code === 'moderation_blocked' ? 'Image blocked by moderation' : 'Image generation failed';
  pt.sendOperationState('gen-image', failedText, {
    opId: item.id, state: 'error', ...item.error?.message ? { oTexts: [item.error.message] } : undefined,
  });
  // a hosted tool failed and the response goes on: the issue stands for the lost image, and is replayed to the model
  pt.addDialectIssue({ code: 'service-tool', text: `${failedText}.`, detail: item.error?.message ?? undefined, causeCode: item.error?.code ?? undefined });
}

/**
 * Processes web search call actions and sends appropriate placeholders.
 * Handles search, open_page, and find_in_page action types.
 *
 * IMPORTANT: Web search sources vs citations distinction:
 * - sources: ALL search results (e.g., 20 URLs) - bulk data for special web search fragments
 * - citations: High-quality links (2-3) via annotations in message content
 */
function _forwardDoneWebSearchCallItem(pt: IParticleTransmitter, webSearchCall: Extract<OpenAIWire_API_Responses.Response['output'][number], { type: 'web_search_call' }>, opId: string): void {
  _hostedToolWishlistHint('web_search');
  const { action, status } = webSearchCall;

  const doneOpts = { opId, state: 'done' } as const;

  // Handle failed web search (e.g., xAI returns status: 'failed' when web search fails)
  if (status === 'failed') {
    const failedUrl = action && action.type === 'open_page' ? action.url : undefined;
    pt.sendOperationState('search-web', failedUrl ? `Search error: ${sanitizeUrlForDisplay(failedUrl)}` : 'Search error', { opId, state: 'error' });
    return;
  }

  switch (action?.type) {
    case 'search':
      const queries: string[] = action.queries?.length ? action.queries : action.query ? [action.query] : [];
      const sourceUrls: string[] = action.sources?.map((s: any) => s.url).filter(url => !!url) ?? [];
      const foundCount = sourceUrls.length;
      let doneText = 'Search completed';
      if (foundCount) doneText += `: ${foundCount} result${foundCount > 1 ? 's' : ''}`;
      if (queries.length) doneText += (foundCount ? ' for' : ' - for') + (queries.length > 1 ? ` ${queries.length} queries` : '') + ': ' + queries.join(', ');
      pt.sendOperationState('search-web', doneText, { ...doneOpts, ...queries.length ? { iTexts: queries } : undefined, ...sourceUrls.length ? { oTexts: sourceUrls } : undefined });
      break;

    case 'open_page':
      // Action: opening/visiting a specific web page
      pt.sendOperationState('search-web', `Retrieved ${action.url ? sanitizeUrlForDisplay(action.url) : 'web page'}`, { ...doneOpts, ...action.url ? { iTexts: [action.url], oTexts: [action.url] } : undefined });
      break;

    case 'find':
    case 'find_in_page':
      // Action: searching for a pattern within an opened page
      pt.sendOperationState('search-web', action.pattern
        ? (action.url ? `Searched for "${action.pattern}" on ${sanitizeUrlForDisplay(action.url)}` : `Searched page for "${action.pattern}"`)
        : 'Searched web page', { ...doneOpts, ...action.pattern ? { iTexts: [action.pattern] } : undefined });
      break;

    default:
      const _exhaustiveCheck: never = action;
      // fallthrough
    case undefined:
      console.log(`[DEV] AIX: Unknown web_search_call action:`, { action });
      break;
  }
}

/**
 * [OpenAI, 2026-12-11] Persistent reasoning: the response's `reasoning_deadline` item, kept on the message (message-scoped).
 * A conversation is in persistent mode when its first assistant turn carries this item: later persistent requests send
 * it back, and the API refuses them without it (kb/modules/LLM-openai-responses.md).
 */
function _forwardReasoningDeadlineItem(pt: IParticleTransmitter, item: OpenAIWire_Responses_Items.OutputReasoningDeadlineItem): void {
  pt.sendSetVendorState({
    p: 'svs',
    vendor: 'openai-persistent',
    state: { deadlineItem: item }, // whole: it goes back as issued, with the fields this build does not know
  });
}

/**
 * Processes code interpreter call and emits appropriate particles.
 * Handles code execution results from xAI/OpenAI code_interpreter tool.
 *
 * Pattern follows Gemini's code execution handling:
 * - addCodeExecutionInvocation for the code being executed
 * - addCodeExecutionResponse for each output result
 */
function _forwardDoneCodeInterpreterCallItem(pt: IParticleTransmitter, codeInterpreterCall: Extract<OpenAIWire_API_Responses.Response['output'][number], { type: 'code_interpreter_call' }>): void {
  _hostedToolWishlistHint('code_interpreter');
  const { id, code, outputs, status, container_id } = codeInterpreterCall;

  // -> Session container (message-scoped): promote for cross-turn reuse (round-trip + explicit pinning) and file downloads.
  // OpenAI omits a retention field, so we stamp now+20min (its inactivity TTL); the client's reuse walk gates on it.
  if (container_id)
    pt.sendSetVendorState({
      p: 'svs',
      vendor: 'openai-container',
      state: { container: { id: container_id, expiresAt: new Date(Date.now() + OPENAI_DEFAULT_CONTAINER_TTL_MS).toISOString() } },
    });

  // <- Emit code (like Gemini's executableCode)
  if (code)
    pt.addCodeExecutionInvocation(id, '', code, 'code_interpreter');

  // <- Accumulate outputs by type, then emit: logs (non-error), logs (error), images
  const isError = status === 'failed';
  let accLogs = '';
  let accErrorLogs = '';
  const accImages: { url: string }[] = [];

  if (outputs && Array.isArray(outputs))
    for (const output of outputs) {
      switch (output.type) {
        case 'logs':
          if (isError) accErrorLogs += (accErrorLogs ? OPENAI_RESPONSES_SAME_PART_SPACER /* reusing constant */ : '') + output.logs;
          else accLogs += (accLogs ? OPENAI_RESPONSES_SAME_PART_SPACER : '') + output.logs;
          break;
        case 'image':
          accImages.push(output);
          break;
        default:
          const _exhaustiveCheck: never = output;
          console.log(`[DEV] AIX: Unknown code_interpreter_call output:`, { output });
          break;
      }
    }

  // Emit accumulated logs
  if (accLogs)
    pt.addCodeExecutionResponse(id, false, accLogs, 'code_interpreter', 'upstream');
  if (accErrorLogs)
    pt.addCodeExecutionResponse(id, true, accErrorLogs, 'code_interpreter', 'upstream');

  // Emit images last
  for (const imgOutput of accImages) {
    const imgMatch = imgOutput.url.match(/^data:([^;]+);base64,(.+)$/);
    if (imgMatch) {
      const [, mimeType, base64Data] = imgMatch;
      const hintSkipResize = base64Data.length <= INLINE_IMAGE_SKIP_RESIZE_MAX_B64_BYTES;
      pt.appendImageInline(mimeType, base64Data, 'Code interpreter output', 'code_interpreter', '', hintSkipResize);
    } else
      pt.addCodeExecutionResponse(id, false, `[Generated image: ${imgOutput.url}]`, 'code_interpreter', 'upstream');
  }

  // Error message if status is failed and no outputs were provided
  if (isError && !accLogs && !accErrorLogs && !accImages.length)
    pt.addCodeExecutionResponse(id, true, 'Code execution failed', 'code_interpreter', 'upstream');

}

/**
 * Processes custom tool call and emits appropriate particles.
 *
 * [xAI] For now, we just show a placeholder indicating the search was performed.
 * [xAI] Mainly for xAI, that has some custom tools defined and we get events about them.
 *
 * The actual search results are typically reflected in the model's text response.
 */
function _forwardDoneCustomToolCallItem(pt: IParticleTransmitter, customToolCall: Extract<OpenAIWire_API_Responses.Response['output'][number], { type: 'custom_tool_call' }>, opId: string): void {
  const { name, input, status } = customToolCall;

  // [xAI] 2026-08-14: x_* tool calls can come back with status 'failed'
  const isError = status === 'failed';
  const doneOpts = { opId, state: isError ? 'error' : 'done' } as const;

  // Show a placeholder for the custom tool call (these arrive in output_item.done, so they're terminal)
  // xAI x_search tools include: x_user_search, x_keyword_search, x_semantic_search, x_thread_fetch, ...
  if (name.startsWith('x_'))
    pt.sendOperationState('search-web', isError ? `X search error: ${name}` : `X search: ${name}${input ? ` (${input.slice(0, 50)}${input.length > 50 ? '...' : ''})` : ''}`, doneOpts);
  else
    pt.sendOperationState('code-exec' /* WEAK cast, this is not a fit */, isError ? `Custom tool error: ${name}` : `Custom tool: ${name}`, doneOpts);
}


// Support functions

/**
 * Generic function to compare two objects and return their differences.
 * Uses JSON.stringify for deep comparison of top-level properties.
 */
function _warnIfObjectPropertiesDiffer(
  a: object,
  b: object,
  excludeFields: string[] = [],
): null | Record<string, { a: any, b: any }> {

  // Get all keys from both objects
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  const allKeys = new Set([...aKeys, ...bKeys]);

  // Remove excluded fields
  const fieldsToCompare = Array.from(allKeys).filter(key => !excludeFields.includes(key));

  // Compare each property using JSON.stringify for deep comparison
  const diff: Record<string, { a: any, b: any }> = {};

  for (const key of fieldsToCompare) {
    const aValue = (a as any)[key];
    const bValue = (b as any)[key];

    // Deep compare using JSON.stringify
    const aStr = JSON.stringify(aValue);
    const bStr = JSON.stringify(bValue);

    if (aStr !== bStr) {
      diff[key] = { a: aValue, b: bValue };
    }
  }

  return hasKeys(diff) ? diff : null;
}
