#!/usr/bin/env tsx
/**
 * LLM Parameter Sweep Tool
 *
 * Tests which parameter values are accepted by various LLM vendor APIs.
 * Iterates: vendors -> models -> sweep parameters -> parameter values,
 * sending minimal requests and reporting pass/fail for each.
 *
 * Usage:
 *   npx tsx tools/develop/llm-parameter-sweep/sweep.ts --dialect openai --key sk-... --model-filter "gpt-4o-mini" --max-models 1
 *   npx tsx tools/develop/llm-parameter-sweep/sweep.ts --config path/to/config.json
 *   npx tsx tools/develop/llm-parameter-sweep/sweep.ts --help
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import type { AixAPI_Access, AixAPI_Model, AixAPIChatGenerate_Request, AixTools_ToolDefinition, AixTools_ToolsPolicy, AixWire_Particles } from '~/modules/aix/server/api/aix.wiretypes';
import type { IParticleTransmitter, ParticleCGControlOp, ParticleCGDialectEndReason, ParticleDialectIssue, ParticleServerLogLevel } from '~/modules/aix/server/dispatch/chatGenerate/parsers/IParticleTransmitter';
import type { ModelDescriptionSchema } from '~/modules/llms/server/llm.server.types';
import { ChatGenerateDispatch, createChatGenerateDispatch } from '~/modules/aix/server/dispatch/chatGenerate/chatGenerate.dispatch';
import { listModelsRunDispatch } from '~/modules/llms/server/listModels.dispatch';
import { fetchResponseOrTRPCThrow, TRPCFetcherError } from '~/server/trpc/trpc.router.fetchers';


// --- SWEEP DEFINITIONS ---

const SWEEP_DEFINITIONS = [

  // Cross-vendor: temperature
  defineSweep({
    name: 'temperature',
    description: 'Temperature parameter acceptance range',
    applicability: { type: 'all' },
    applyToModel: (value) => ({ temperature: value }),
    values: [0, 0.5, 1.0, 1.5, 2.0],
    mode: 'enumerate',
  }),

  // OpenAI: temperature with/without reasoning
  defineSweep({
    name: 'oai-temperature-think-high',
    description: 'Temperature parameter acceptance range',
    applicability: { type: 'all' },
    applyToModel: (value) => ({ temperature: value, reasoningEffort: 'high' }),
    values: [0, 0.5, 1.0, 1.5, 2.0],
    mode: 'enumerate',
  }),
  defineSweep({
    name: 'oai-temperature-think-none',
    description: 'Temperature parameter acceptance range',
    applicability: { type: 'all' },
    applyToModel: (value) => ({ temperature: value, reasoningEffort: 'none' }),
    values: [0, 0.5, 1.0, 1.5, 2.0],
    mode: 'enumerate',
  }),

  // OpenAI: reasoning effort (Chat Completions + Responses API)
  defineSweep({
    name: 'oai-reasoning-effort',
    description: 'OpenAI reasoning_effort values',
    applicability: { type: 'dialects', dialects: ['openai', 'azure', 'openrouter'] },
    applyToModel: (value) => ({ reasoningEffort: value }),
    values: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max' /* [2026-07-09] GPT-5.6+ */] satisfies AixAPI_Model['reasoningEffort'][],
    neuteredValues: ['medium'], // medium is the default, so only-medium means no real support
    mode: 'enumerate',
  }),

  // OpenAI: reasoning mode (Responses API, GPT-5.6+)
  defineSweep({
    name: 'oai-reasoning-mode',
    description: 'OpenAI reasoning.mode values (Responses API + OpenRouter tunnel, GPT-5.6+)',
    applicability: { type: 'dialects', dialects: ['openai', 'openrouter'] },
    applyToModel: (value) => ({ vndOaiReasoningMode: value }),
    values: ['standard', 'pro'] satisfies AixAPI_Model['vndOaiReasoningMode'][],
    neuteredValues: ['standard'], // standard is the default, so only-standard means no real support
    mode: 'enumerate',
    // [2026-07-10] reasoning.mode only exists on the Responses API: the Chat Completions adapter does not carry it,
    // so a CC-dispatched probe would 200 without the API ever seeing the param (false pass on gpt-4o/4.1/3.5 etc.)
    preflightFail: (body, value) => body?.reasoning?.mode === value ? null
      : `not carried on wire: reasoning.mode=${body?.reasoning?.mode ?? '(unset)'} (Responses-only param)`,
  }),

  // OpenAI: persistent reasoning (Responses API, beta - GPT-6.3 Astra)
  defineSweep({
    name: 'oai-persistent',
    description: 'OpenAI reasoning.experimental.persistent.deadline values (Responses API): a time budget in place of the effort level',
    applicability: { type: 'dialects', dialects: ['openai'] },
    applyToModel: (value) => ({ vndOaiPersistent: value }),
    values: ['24h'] satisfies AixAPI_Model['vndOaiPersistent'][],
    mode: 'enumerate',
    // Responses-only: a Chat Completions dispatch would pass without the API seeing it
    preflightFail: (body, value) => body?.reasoning?.experimental?.persistent?.deadline === value ? null
      : 'not carried on wire: reasoning.experimental.persistent (Responses-only param)',
  }),

  // OpenAI: verbosity (Responses API)
  defineSweep({
    name: 'oai-verbosity',
    description: 'OpenAI text.verbosity values (Responses API)',
    applicability: { type: 'dialects', dialects: ['openai', 'openrouter'] },
    applyToModel: (value) => ({ vndOaiVerbosity: value }),
    values: ['low', 'medium', 'high'] satisfies AixAPI_Model['vndOaiVerbosity'][],
    neuteredValues: ['medium'], // medium is the default, so only-medium means no real support
    mode: 'enumerate',
  }),

  // OpenAI: image generation (Responses API)
  defineSweep({
    name: 'oai-image-generation',
    description: 'OpenAI image generation quality (off/mq/hq)',
    applicability: { type: 'dialects', dialects: ['openai'] },
    applyToModel: (value) => value ? { vndOaiImageGeneration: value } : {},
    values: ['hq'] satisfies (AixAPI_Model['vndOaiImageGeneration'] | null)[],
    mode: 'enumerate',
  }),

  // OpenAI: web search context (Responses API)
  defineSweep({
    name: 'oai-web-search',
    description: 'OpenAI web search context size (off/medium)',
    applicability: { type: 'dialects', dialects: ['openai'] },
    applyToModel: (value) => value ? { vndOaiWebSearchContext: value } : {},
    values: ['high'] satisfies (AixAPI_Model['vndOaiWebSearchContext'] | null)[],
    mode: 'enumerate',
  }),


  // Anthropic: effort
  defineSweep({
    name: 'ant-effort',
    description: 'Anthropic output_config.effort values',
    applicability: { type: 'dialects', dialects: ['anthropic'] },
    applyToModel: (value) => ({ reasoningEffort: value }),
    values: ['low', 'medium', 'high', 'xhigh', 'max'] satisfies AixAPI_Model['reasoningEffort'][],
    mode: 'enumerate',
  }),

  // Anthropic: thinking budget
  defineSweep({
    name: 'ant-thinking-budget',
    description: 'Anthropic thinking.budget_tokens boundaries',
    applicability: { type: 'dialects', dialects: ['anthropic'] },
    applyToModel: (value) => ({
      vndAntThinkingBudget: value,
      maxTokens: 16384,
    }),
    values: [1024, 8192, 16384, 32768, 65536],
    mode: 'enumerate',
    // [2026-06-09] The adapter coerces thinking to 'adaptive' on adaptive-only models (Fable/Mythos 5):
    // the coerced request would 200 and record a false pass for a budget the raw API rejects (and ignores).
    // Only the mode is checked, not the value: budget clamping to max_tokens-1 is accepted adapter behavior.
    preflightFail: (body) => body?.thinking?.type === 'enabled' ? null
      : `coerced on wire: thinking.type=${body?.thinking?.type ?? '(unset)'} (expected 'enabled')`,
  }),


  // Gemini 3+: model-specific thinking levels. Gemini 4 Neon, Hydrogen and Helium add xhigh.
  defineSweep({
    name: 'gemini-thinking-level',
    description: 'Gemini thinkingConfig.thinkingLevel values',
    applicability: { type: 'dialects', dialects: ['gemini'] },
    applyToModel: (value) => value ? { reasoningEffort: value } : {}, // null = vendor default
    values: ['minimal', 'low', 'medium', 'high', 'xhigh'] satisfies (AixAPI_Model['reasoningEffort'] | null)[],
    mode: 'enumerate',
  }),

  // Gemini: thinking budget (Gemini 2.x)
  // - Range: 0 to 24576
  // - Values 1-1024 get rounded up to 1024
  // - 0 = disable thinking
  defineSweep({
    name: 'gemini-thinking-budget',
    description: 'Gemini thinkingConfig.thinkingBudget boundaries',
    applicability: { type: 'dialects', dialects: ['gemini'] },
    applyToModel: (value) => ({
      vndGeminiThinkingBudget: value,
    }),
    values: [0, 1024, 16384, 24576, 32768, 65535],
    mode: 'enumerate',
  }),


  // xAI: reasoning effort (Responses API)
  // grok-4.3: none/low/medium/high (default 'low')
  // grok-4.20-multi-agent: low/medium/high/xhigh (4 vs 16 agents)
  defineSweep({
    name: 'xai-reasoning-effort',
    description: 'xAI reasoning.effort values',
    applicability: { type: 'dialects', dialects: ['xai'] },
    applyToModel: (value) => ({ reasoningEffort: value }),
    values: ['none', 'low', 'medium', 'high', 'xhigh'] satisfies AixAPI_Model['reasoningEffort'][],
    mode: 'enumerate',
  }),

  // xAI: web search
  defineSweep({
    name: 'xai-web-search',
    description: 'xAI web search capability',
    applicability: { type: 'dialects', dialects: ['xai'] },
    applyToModel: (value) => ({ vndXaiWebSearch: value }),
    values: ['auto'] satisfies AixAPI_Model['vndXaiWebSearch'][],
    mode: 'enumerate',
  }),

  // Meta AI: reasoning effort (Responses API)
  // Muse Spark / Wonder: minimal/low/medium/high/xhigh, plus 'max' on muse-wonder-1.0, muse-spark-1.3 and 1.3-contributor
  // (served since 2026-10). 'none' 400s on every model.
  defineSweep({
    name: 'metaai-reasoning-effort',
    description: 'Meta reasoning.effort values',
    applicability: { type: 'dialects', dialects: ['metaai'] },
    applyToModel: (value) => ({ reasoningEffort: value }),
    values: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] satisfies AixAPI_Model['reasoningEffort'][],
    mode: 'enumerate',
  }),

  // Meta AI: web search context (the OpenAI-shaped hosted web_search tool; $2.50 / 1K queries)
  defineSweep({
    name: 'metaai-web-search',
    description: 'Meta web_search search_context_size values',
    applicability: { type: 'dialects', dialects: ['metaai'] },
    applyToModel: (value) => ({ vndOaiWebSearchContext: value }),
    values: ['low', 'medium', 'high'] satisfies AixAPI_Model['vndOaiWebSearchContext'][],
    mode: 'enumerate',
  }),

] as const satisfies SweepDefinition<any>[];


// --- TOOL PROBE DEFINITIONS ---

/**
 * Tool probes verify real function-calling support by invoking a tool and inspecting the response.
 * Distinct from sweeps (which vary AixAPI_Model parameters): a probe sets request-level `tools` + `toolsPolicy`
 * and a user prompt, then classifies pass/fail from the parser's function-call events.
 *
 * Output: passing probes are written to the dialect JSON under `probe.outputKey` as a list of `probe.passValue`
 * entries (e.g. `"fn": ["auto"]`). Absence of the key means the probe did not pass for that model.
 */
interface ToolProbeDefinition {
  /** Probe name, shown in logs. Also used as the output JSON key (e.g. 'fn'). */
  name: string;
  /** Human-readable description for --help */
  description: string;
  applicability:
    | { type: 'all' }
    | { type: 'dialects'; dialects: AixAPI_Access['dialect'][] };
  userPrompt: string;
  tools: AixTools_ToolDefinition[];
  toolsPolicy: AixTools_ToolsPolicy;
  /** Function name that must be called for the probe to pass. */
  expectedFunctionName: string;
  /** Value listed under the output key when the probe passes (e.g. 'auto'). */
  passValue: string;
  /** Optional additional validation on the parsed args object (must return true). */
  validateArgs?: (args: any) => boolean;
  /**
   * If set, after the model emits a valid tool call we inject a canned tool_response and re-dispatch.
   * Pass then additionally requires: turn 2 emits text (no loop, no empty), and that text contains
   * at least one of `signalTokens` (case-insensitive substring) - proving the model actually consumed
   * the tool result rather than ignoring it.
   */
  roundtrip?: {
    /** Serialized tool result (typically a JSON-stringified object). Must be a JSON object string per validation upstream. */
    cannedResult: string;
    /** At least one of these substrings must appear (case-insensitive) in turn 2's text. */
    signalTokens: string[];
  };
  /**
   * Wire-fidelity check: return an error string when the built request body does NOT carry the probed
   * semantics - adapter hotfixes may silently coerce (e.g. Fable/Mythos 5: tool_choice 'any' -> 'auto' + hint).
   * Probes record raw API capability, not adapter-compatibility behavior. Return null when faithful or not applicable.
   */
  preflightFail?: (body: any, dialect: AixAPI_Access['dialect']) => string | null;
}

const _getWeatherTool: AixTools_ToolDefinition = {
  type: 'function_call',
  function_call: {
    name: 'get_current_weather',
    description: 'Look up the current weather for a given city. Call this whenever the user asks about current weather conditions.',
    input_schema: {
      properties: {
        location: { type: 'string', description: 'The city and optional region/country, e.g. "Tokyo, Japan".' },
        unit: { type: 'string', description: 'Temperature unit.', enum: ['celsius', 'fahrenheit'] },
      },
      required: ['location'],
    },
  },
};

const TOOL_PROBE_DEFINITIONS: ToolProbeDefinition[] = [
  {
    name: 'fn',
    description: 'Basic function-calling (single tool, policy=auto). Pass = real tool call with valid args.',
    applicability: { type: 'all' },
    userPrompt: 'What is the current weather in Tokyo? Use the provided tool to find out.',
    tools: [_getWeatherTool],
    toolsPolicy: { type: 'auto' },
    expectedFunctionName: 'get_current_weather',
    passValue: 'auto',
    validateArgs: (args) => typeof args?.location === 'string' && args.location.length > 0,
  },
  {
    name: 'fn',
    description: 'Forced tool call (single tool, policy=any). Pass = tool call is emitted with valid args.',
    applicability: { type: 'all' },
    userPrompt: 'What is the current weather in Tokyo? You must call the available tool.',
    tools: [_getWeatherTool],
    toolsPolicy: { type: 'any' },
    expectedFunctionName: 'get_current_weather',
    passValue: 'required',
    validateArgs: (args) => typeof args?.location === 'string' && args.location.length > 0,
    // [2026-06-09] 'required' must reflect raw API support for forced tool use: on adaptive-only Anthropic
    // models (Fable/Mythos 5) the adapter downgrades 'any' -> 'auto' + system hint, which would pass here.
    // [2026-09-02] same for Meta (tool_choice accepts only 'auto', the Responses adapter degrades). Judged only when
    // the body carries a `tool_choice` (Anthropic object / OpenAI-family string); Gemini's tool_config is not inspected.
    preflightFail: (body) => {
      const tc = body?.tool_choice;
      if (tc === undefined || tc === null) return null;
      const forced = tc?.type === 'any' || tc?.type === 'function' || tc === 'required';
      return forced ? null : `coerced on wire: tool_choice=${JSON.stringify(tc)} (expected a forced tool choice)`;
    },
  },
  {
    name: 'fn',
    description: 'Round-trip: tool call then canned response, verify model produces coherent text (2 API calls).',
    applicability: { type: 'all' },
    userPrompt: 'What is the current weather in Tokyo? Use the provided tool to find out.',
    tools: [_getWeatherTool],
    toolsPolicy: { type: 'auto' },
    expectedFunctionName: 'get_current_weather',
    passValue: 'roundtrip',
    validateArgs: (args) => typeof args?.location === 'string' && args.location.length > 0,
    roundtrip: {
      cannedResult: JSON.stringify({ temperature_c: 18, condition: 'cloudy', wind_kph: 12 }),
      // 'cloudy' is the strongest signal (unambiguous, lowercase-stable); '18' also works.
      signalTokens: ['cloudy', '18'],
    },
  },
];


interface SweepDefinition<TValue> {
  name: string;
  description: string;
  applicability:
    | { type: 'all' }
    | { type: 'dialects'; dialects: AixAPI_Access['dialect'][] };
  values: TValue[];
  applyToModel: (value: TValue) => Partial<AixAPI_Model>;
  mode: 'enumerate' | 'bisect';
  /** For bisect mode: precision to stop binary search */
  bisectPrecision?: number;
  /** If ALL passing values are in this set, the parameter is considered neutered (default-only, not truly supported) */
  neuteredValues?: TValue[];
  /**
   * Wire-fidelity check: return an error string when the built request body does NOT faithfully carry
   * the swept value - adapter hotfixes may silently coerce parameters (recorded as 'fail', no API call made).
   * Return null when faithful.
   */
  preflightFail?: (body: any, value: TValue) => string | null;
}

type SweepValue = string | number | boolean | null;

function defineSweep<const TValue>(definition: SweepDefinition<TValue>) {
  return definition;
}

/**
 * [2026-07-11] Default per-dialect model filters, applied when NEITHER the vendor config nor the CLI provides one.
 * Keeps ad-hoc scans fast and focused on current-gen models (prefixes: gpt-6 included for forward-compat; the
 * gpt-4/gpt-3.5 era is excluded). Any explicit config `modelFilter` or CLI `--model-filter` takes precedence.
 */
const DEFAULT_VENDOR_MODEL_FILTERS: Record<string, string[]> = {
  openai: ['gpt-5', 'gpt-6', 'o'],
  openrouter: ['anthropic/claude', 'openai/gpt-5', 'google/gemini'],
};

/** Check if passing values are neutered (only default/no-op values passed) */
function isSweepNeutered(sweepName: string, passingValues: SweepValue[]): boolean {
  const sweepDef = SWEEP_DEFINITIONS.find(s => s.name === sweepName);
  if (!sweepDef?.neuteredValues?.length || passingValues.length === 0) return false;
  return passingValues.every(v => (sweepDef.neuteredValues as SweepValue[]).includes(v));
}

// ============================================================================
// Types
// ============================================================================

// ANSI only on a terminal: piped or captured logs stay plain text
const _ansi = (code: string) => process.stdout.isTTY ? `\x1b[${code}m` : '';
const COLORS = {
  reset: _ansi('0'),
  bright: _ansi('1'),
  dim: _ansi('2'),
  red: _ansi('31'),
  green: _ansi('32'),
  yellow: _ansi('33'),
  cyan: _ansi('36'),
  magenta: _ansi('35'),
} as const;

// Non-streaming reasoning calls can take minutes; past this a request is 'blocked' (no verdict), never a hang
const REQUEST_TIMEOUT_MS = 240_000;

interface CliOptions {
  config?: string;
  dialect?: string;
  key?: string;
  host?: string;
  modelFilter?: string;
  sweepFilter?: string;
  delay: number;
  maxModels: number;
  verbose: boolean;
  debug: boolean;
  includeSymlinks: boolean;
  dryRun: boolean;
  sequential: boolean;
  mergeModels: boolean;
}

// Types: Config File

interface SweepConfigFile {
  delayMs?: number;
  maxTokens?: number;
  vendors: Record<string, SweepConfigFile_Vendor>;
}

interface SweepConfigFile_Vendor {
  access: AixAPI_Access;
  sweeps?: string[];                // names of built-in sweeps from SWEEP_DEFINITIONS
  modelFilter?: string | string[];  // prefix(es) to match model IDs
  baseModelOverrides?: Partial<AixAPI_Model>;
}

// Types: Sweep Results

interface VendorSweepResult {
  vendorName: string;
  dialect: AixAPI_Access['dialect'];
  modelsAvailable: number;
  modelsTested: number;
  models: ModelSweepResult[];
  modelFilter?: string; // effective filter used (from config and/or CLI)
}

interface ModelSweepResult {
  modelId: string;
  modelLabel: string;
  results: TestResult[];
}

interface TestResult {
  sweepName: string;
  paramValue: SweepValue;
  outcome: TestOutcome;
  errorMessage: string | null; // source of truth for non-pass outcomes (always set when outcome !== 'pass')
  errorCategory?: ErrorCategory; // secondary, used for symbol display
  httpStatus?: number;
  responseText?: string;
  verboseLogs: string[];       // --verbose: response/error details
  debugRequestAixModel?: string; // --debug: AixAPI_Model JSON
  debugRequestBody?: string;   // --debug: request body JSON
  durationMs: number;
}

type TestOutcome = 'pass' | 'fail' | 'blocked' | 'truncated' | 'error';


type ErrorCategory =
  | 'exception' // exception testing the parameter
  | 'dialect'   // parsing fails
  | 'abort' | 'connection' | 'http' | 'parse'; // tRPC errors


// ============================================================================
// SweepCollectorTransmitter - Lightweight IParticleTransmitter for probing
// ============================================================================

class SweepCollectorTransmitter implements IParticleTransmitter {
  text: string = '';
  dialectIssue: string | null = null; // the first issue that failed the generation, or a filter stop: the probe failed
  tokenStopReason: AixWire_Particles.GCTokenStopReason | null = null;
  endReason: string | null = null;

  // Function-call capture (for tool probes)
  fnInvocationCount: number = 0;
  firstFnId: string | null = null;
  firstFnName: string | null = null;
  firstFnArgs: string = '';
  private _firstArgsCompleteFromStart: boolean = false;

  // Vendor state capture (for round-trip continuity - e.g. Gemini 3 requires echoing thoughtSignature on functionCall parts)
  geminiThoughtSignature: string | null = null;

  get hasText(): boolean { return this.text.length > 0; }
  get hasError(): boolean { return this.dialectIssue !== null; }
  get hasFnInvocation(): boolean { return this.fnInvocationCount > 0; }

  // Parser-initiated Control
  setDialectEnded(reason: ParticleCGDialectEndReason): void {
    this.endReason = reason;
  }

  addDialectIssue(issue: ParticleDialectIssue, _serverLog?: ParticleServerLogLevel): void {
    // the first issue that fails the generation: the probe failed (its words replace a bare filter stop reason)
    if (issue.code !== 'service-tool' && issue.effect !== 'notice' && (this.dialectIssue === null || this.dialectIssue === this.tokenStopReason))
      this.dialectIssue = issue.text || [issue.code ?? 'service-error', issue.causeCode, issue.detail].filter(Boolean).join(': ');
  }

  // Parts data - only collect text, everything else is a no-op
  endMessagePart(): void { /* no-op */ }

  appendText(textChunk: string): void {
    this.text += textChunk;
  }

  appendReasoningText(_textChunk: string, _options?: { weak?: 'tag'; restart?: boolean }): void { /* no-op */ }
  setReasoningSignature(_signature: string): void { /* no-op */ }
  addReasoningRedactedData(_data: string): void { /* no-op */ }
  appendAutoText_weak(textChunk: string): void { this.text += textChunk; }
  appendAudioInline(_mimeType: string, _base64Data: string, _label: string, _generator: string, _durationMs: number): void { /* no-op */ }
  appendImageInline(_mimeType: string, _base64Data: string, _label: string, _generator: string, _prompt: string): void { /* no-op */ }
  appendVideoInline(_mimeType: string, _base64Data: string, _label: string, _generator: string): void { /* no-op */ }
  appendHostedResource(_hres: any): void { /* no-op */ }
  appendVoidNotice(_vnt: any): void { /* no-op */ }
  startFunctionCallInvocation(id: string | null, functionName: string, _expectedArgsFmt: 'incr_str' | 'json_object', args: string | object | null): void {
    this.fnInvocationCount++;
    if (this.firstFnName === null) {
      this.firstFnName = functionName;
      this.firstFnId = id;
      if (args != null) {
        this.firstFnArgs = typeof args === 'string' ? args : JSON.stringify(args);
        this._firstArgsCompleteFromStart = true;
      }
    }
  }

  appendFunctionCallInvocationArgs(_id: string | null, argsJsonChunk: string): void {
    // Only accumulate chunks for the first invocation, and only if `start` did not already deliver complete args.
    if (this.fnInvocationCount === 1 && !this._firstArgsCompleteFromStart)
      this.firstFnArgs += argsJsonChunk;
  }
  addCodeExecutionInvocation(_id: string | null, _language: string, _code: string, _author: 'gemini_auto_inline' | 'code_interpreter'): void { /* no-op */ }
  addCodeExecutionResponse(_id: string | null, _error: boolean | string, _result: string, _executor: 'gemini_auto_inline' | 'code_interpreter', _environment: 'upstream'): void { /* no-op */ }
  appendUrlCitation(_title: string, _url: string, _citationNumber?: number, _startIndex?: number, _endIndex?: number, _textSnippet?: string, _pubTs?: number): void { /* no-op */ }

  // Special
  sendCGControl(_cgCOp: ParticleCGControlOp, _flushQueue?: boolean): void { /* no-op */ }
  sendOperationState(_mot: 'search-web' | 'gen-image' | 'code-exec', _text: string, _opts?: any): void { /* no-op */ }
  sendSetVendorState(svs: any): void {
    // Capture Gemini thoughtSignature for round-trip tool continuity (see parser: sendSetVendorState({p:'svs', vendor:'gemini', state:{thoughtSignature}}))
    if (svs?.vendor === 'gemini' && typeof svs?.state?.thoughtSignature === 'string' && !this.geminiThoughtSignature)
      this.geminiThoughtSignature = svs.state.thoughtSignature;
  }

  // Non-parts data
  setModelName(_modelName: string): void { /* no-op */ }
  setProviderInfraLabel(_label: string): void { /* no-op */ }
  setUpstreamHandle(_handle: string, _type: string): void { /* no-op */ }
  setTokenStopReason(reason: AixWire_Particles.GCTokenStopReason): void {
    this.tokenStopReason = reason;
    // a filter stop the parser has no words for is stated by the transmitter's end, which this collector has none of
    if (reason.startsWith('filter-'))
      this.dialectIssue ??= reason;
  }
  updateMetrics(_update: Partial<AixWire_Particles.CGSelectMetrics>): void { /* no-op */ }
}


// ============================================================================
// Minimal Request Construction
// ============================================================================

function createMinimalChatRequest(): AixAPIChatGenerate_Request {
  return {
    systemMessage: null,
    chatSequence: [{
      role: 'user' as const,
      parts: [{ pt: 'text' as const, text: 'just say `hi`' }],
    }],
  };
}

function createBaseModel(modelId: string, maxTokens: number): AixAPI_Model {
  return {
    id: modelId,
    acceptsOutputs: ['text'],
    // NOTE: we do NOT desire any default temperture here!
    maxTokens,
  };
}

/** Derive AixAPI_Model overrides from the model's interfaces array (mirrors aix.client.ts) */
function modelOverridesFromInterfaces(interfaces: string[]): Partial<AixAPI_Model> {
  const overrides: Partial<AixAPI_Model> = {};

  // Output modalities (mirrors aix.client.ts logic)
  // FIXME: FLAW, THIS IS REFERENCING THE FUTURE - Chicken/Egg
  //        Right now we have a chicken-and-egg problem where we need to
  //        This may under-report capabilities for in image gen/audio output (not tested yet)
  //        We do 'fix' this for images by checking 'vndOaiImageGeneration' in OAI chatCompletions (no issue in Responses API)
  //        - Long term we shall get rid of the modalities, which is client-side logic, and let the server-side(S) compute them
  const acceptsOutputs: AixAPI_Model['acceptsOutputs'] = [];
  if (!interfaces.includes('outputs-no-text')) acceptsOutputs.push('text');
  if (interfaces.includes('outputs-audio')) acceptsOutputs.push('audio');
  if (interfaces.includes('outputs-image')) acceptsOutputs.push('image');
  overrides.acceptsOutputs = acceptsOutputs;

  // Output APIs
  if (interfaces.includes('oai-responses'))
    overrides.vndOaiResponsesAPI = true;

  // Client-side HotFixes
  // 2026-02-18: NOTE: disabling this, as we may be actually testing the temperature
  // if (interfaces.includes('hotfix-no-temperature'))
  //   overrides.temperature = null;

  return overrides;
}

/** Derive AixAPI_Model overrides from the model ID (name-based heuristics) */
function modelOverridesFromId(modelId: string, dialect: string): Partial<AixAPI_Model> {
  const overrides: Partial<AixAPI_Model> = {};
  // Enable web search for deep-research and search-api models (OpenAI only for now)
  if (dialect === 'openai' && (modelId.includes('-deep-research-') || modelId.includes('-search-api-'))) {
    overrides.vndOaiWebSearchContext = 'medium';
  }
  return overrides;
}


// ============================================================================
// Core Test Function
// ============================================================================

async function testParameterValue(
  access: AixAPI_Access,
  modelId: string,
  sweepDef: SweepDefinition<SweepValue>,
  value: SweepValue,
  maxTokens: number,
  baseModelOverrides: Partial<AixAPI_Model> | undefined,
): Promise<TestResult> {
  const startTime = Date.now();
  const baseModel = createBaseModel(modelId, maxTokens);
  const modelOverrides = sweepDef.applyToModel(value);
  const model: AixAPI_Model = { ...baseModel, ...baseModelOverrides, ...modelOverrides };
  const debugRequestAixModel = JSON.stringify(model);
  const chatGenerate = createMinimalChatRequest();

  // Build vendor-specific HTTP request via the AIX dispatch system
  let dispatch: ChatGenerateDispatch | undefined;

  // Captured request body for --debug output - only known after dispatch creation
  let debugRequestBody: string | undefined;

  // Helper to build result with common fields
  const makeResult = (fields: Omit<TestResult, 'sweepName' | 'paramValue' | 'debugRequestBody'>): TestResult => ({
    sweepName: sweepDef.name,
    paramValue: value,
    debugRequestAixModel,
    debugRequestBody,
    ...fields,
  });


  // Create the dispatch, which may throw when building the reuest (e.g. parameter range incompatibility)
  try {
    dispatch = await createChatGenerateDispatch(
      access,
      model,
      chatGenerate,
      false, // streaming = false
      undefined, // sessionAffinityId = none
      false, // enableResumability = false
    );
  } catch (error: any) {
    // Exception during request creation - likely parameter incompatibility with the model/dialect
    return makeResult({
      outcome: 'fail',
      errorCategory: 'dialect',
      errorMessage: error?.message ? String(error.message).slice(0, 300) : String(error).slice(0, 300),
      verboseLogs: [`Exception creating request: ${error?.message || String(error)}`],
      durationMs: Date.now() - startTime,
    });
  }

  const requestBody = 'body' in dispatch.request ? dispatch.request.body : undefined;
  debugRequestBody = requestBody !== undefined ? JSON.stringify(requestBody) : undefined;

  // Wire-fidelity check: classify as fail (without spending an API call) when an adapter hotfix
  // silently coerced the swept parameter - a coerced request would otherwise record a false pass
  if (sweepDef.preflightFail) {
    const failReason = sweepDef.preflightFail(requestBody, value);
    if (failReason)
      return makeResult({ outcome: 'fail', errorCategory: 'dialect', errorMessage: failReason, verboseLogs: [failReason], durationMs: Date.now() - startTime });
  }


  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    // Execute the request
    const response = await fetchResponseOrTRPCThrow({
      ...dispatch.request,
      name: `Sweep-${sweepDef.name}`,
      signal: timeoutSignal,
      throwWithoutName: true,
    });

    // Read response body
    const body = await response.text();

    // Parse response through the vendor's parser using our collector
    const collector = new SweepCollectorTransmitter();
    let parseError: string | null = null;
    try {
      dispatch.chatGenerateParse(collector, body);
    } catch (error) {
      // Parser exceptions are non-fatal for sweep purposes; we still got an HTTP 200
      // But we capture them for verbose logging
      parseError = error instanceof Error ? error.message : String(error);
    }
    // Build verbose logs array
    const verboseLogs: string[] = [];
    if (parseError)
      verboseLogs.push(`Parse error: ${parseError.slice(0, 100)}`);

    // Check for dialect-level issues reported by the parser
    if (collector.hasError) {
      const errorMessage = collector.dialectIssue || 'Unknown dialect issue';
      verboseLogs.push(`Dialect issue: ${errorMessage}`);
      return makeResult({
        outcome: 'fail',
        errorCategory: 'dialect',
        errorMessage,
        verboseLogs,
        durationMs: Date.now() - startTime,
      });
    }

    // Check tokenStopReason for non-ok outcomes
    const stopReason = collector.tokenStopReason;
    const isValidStop = !stopReason || stopReason === 'ok' || stopReason === 'ok-tool_invocations';
    const isTruncated = stopReason === 'out-of-tokens';

    const preview = collector.hasText
      ? (collector.text.length > 200 ? collector.text.slice(0, 200) + '...' : collector.text)
      : (body.length > 200 ? body.slice(0, 200) + '...' : body);

    // Check if response matches expected "hi" (the test prompt asks to "just say `hi`")
    const responseNormalized = collector.text.trim().toLowerCase().replace(/[^a-z]/g, '');
    if (collector.hasText && responseNormalized !== 'hi')
      verboseLogs.push(`Unexpected response: "${COLORS.yellow}${collector.text.trim().slice(0, 280)}${COLORS.dim}"`);
    else
      verboseLogs.push(`-> ${preview}`);

    if (isTruncated) {
      return makeResult({
        outcome: 'truncated',
        errorMessage: 'out-of-tokens',
        responseText: collector.text || undefined,
        verboseLogs,
        durationMs: Date.now() - startTime,
      });
    }

    if (!isValidStop) {
      return makeResult({
        outcome: 'fail',
        errorCategory: 'dialect',
        errorMessage: `Unexpected stop reason: ${stopReason}`,
        verboseLogs,
        durationMs: Date.now() - startTime,
      });
    }

    return makeResult({
      outcome: 'pass',
      errorMessage: null,
      responseText: collector.text || undefined,
      verboseLogs,
      durationMs: Date.now() - startTime,
    });

  } catch (error: any) {
    const durationMs = Date.now() - startTime;

    if (timeoutSignal.aborted)
      return makeResult({ outcome: 'blocked', errorCategory: 'abort', errorMessage: `timeout ${REQUEST_TIMEOUT_MS / 1000}s`, verboseLogs: [`[timeout ${REQUEST_TIMEOUT_MS / 1000}s]`], durationMs });

    // Structured HTTP/connection error from fetchResponseOrTRPCThrow
    if (error instanceof TRPCFetcherError) {
      const errorMessage = (error.message || '').slice(0, 300);
      // HTTP 503 (Service Unavailable) and 429 (Too Many Requests) are transient:
      // the server is telling us to back off, not that the parameter is unsupported
      const isTransient = error.httpStatus === 503 || error.httpStatus === 429;
      return makeResult({
        outcome: isTransient ? 'blocked' : 'fail',
        httpStatus: error.httpStatus,
        errorCategory: error.category,
        errorMessage,
        verboseLogs: [`[${error.category}${error.httpStatus ? ` ${error.httpStatus}` : ''}] ${errorMessage}`],
        durationMs,
      });
    }

    // Adapter-level error (e.g. parameter incompatibility thrown before fetch)
    const errorMessage = (error?.message || String(error)).slice(0, 300);
    return makeResult({
      outcome: 'error',
      errorCategory: 'exception',
      errorMessage,
      verboseLogs: [`Exception: ${errorMessage}`],
      durationMs,
    });
  }
}


// ============================================================================
// Tool Probe Execution
// ============================================================================

/**
 * Result of a single dispatch+parse cycle. `fatalResult` is set when the dispatch itself failed or
 * produced a non-ok stop reason, meaning the caller should immediately return a classified TestResult
 * (the collector's function-call state is not reliable in that case).
 */
interface _DispatchResult {
  collector: SweepCollectorTransmitter;
  verboseLogs: string[];
  debugRequestBody: string | undefined;
  fatalResult?: Pick<TestResult, 'outcome' | 'errorMessage' | 'errorCategory' | 'httpStatus' | 'verboseLogs'>;
}

/**
 * Build the vendor HTTP request, fetch, parse the response into a collector, and classify top-level outcomes
 * that are independent of probe semantics (dispatch errors, dialect issues, stop reasons, HTTP failures).
 */
async function _dispatchAndCollect(
  access: AixAPI_Access,
  model: AixAPI_Model,
  chatGenerate: AixAPIChatGenerate_Request,
  probeLabel: string,
  preflightFail?: (body: any) => string | null,
): Promise<_DispatchResult> {
  const collector = new SweepCollectorTransmitter();
  const verboseLogs: string[] = [];
  let dispatch: ChatGenerateDispatch | undefined;

  try {
    dispatch = await createChatGenerateDispatch(access, model, chatGenerate, false, undefined /* sessionAffinityId */, false);
  } catch (error: any) {
    const errorMessage = error?.message ? String(error.message).slice(0, 300) : String(error).slice(0, 300);
    return {
      collector, verboseLogs,
      debugRequestBody: undefined,
      fatalResult: {
        outcome: 'fail', errorCategory: 'dialect', errorMessage,
        verboseLogs: [`Exception creating request: ${error?.message || String(error)}`],
      },
    };
  }

  const requestBody = 'body' in dispatch.request ? dispatch.request.body : undefined;
  const debugRequestBody = requestBody !== undefined ? JSON.stringify(requestBody) : undefined;

  // Wire-fidelity check: fail (without spending an API call) when an adapter hotfix coerced the probed semantics
  if (preflightFail) {
    const failReason = preflightFail(requestBody);
    if (failReason)
      return {
        collector, verboseLogs, debugRequestBody,
        fatalResult: { outcome: 'fail', errorCategory: 'dialect', errorMessage: failReason, verboseLogs: [failReason] },
      };
  }

  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchResponseOrTRPCThrow({
      ...dispatch.request,
      name: probeLabel,
      signal: timeoutSignal,
      throwWithoutName: true,
    });
    const body = await response.text();

    try { dispatch.chatGenerateParse(collector, body); }
    catch (error) { verboseLogs.push(`Parse error: ${(error instanceof Error ? error.message : String(error)).slice(0, 100)}`); }

    if (collector.hasError) {
      const errorMessage = collector.dialectIssue || 'Unknown dialect issue';
      verboseLogs.push(`Dialect issue: ${errorMessage}`);
      return {
        collector, verboseLogs, debugRequestBody,
        fatalResult: { outcome: 'fail', errorCategory: 'dialect', errorMessage, verboseLogs },
      };
    }

    const stopReason = collector.tokenStopReason;
    const isValidStop = !stopReason || stopReason === 'ok' || stopReason === 'ok-tool_invocations';
    if (stopReason === 'out-of-tokens') {
      return {
        collector, verboseLogs, debugRequestBody,
        fatalResult: { outcome: 'truncated', errorMessage: 'out-of-tokens', verboseLogs },
      };
    }
    if (!isValidStop) {
      return {
        collector, verboseLogs, debugRequestBody,
        fatalResult: { outcome: 'fail', errorCategory: 'dialect', errorMessage: `Unexpected stop reason: ${stopReason}`, verboseLogs },
      };
    }

    return { collector, verboseLogs, debugRequestBody };

  } catch (error: any) {
    if (timeoutSignal.aborted)
      return {
        collector, verboseLogs, debugRequestBody,
        fatalResult: { outcome: 'blocked', errorCategory: 'abort', errorMessage: `timeout ${REQUEST_TIMEOUT_MS / 1000}s`, verboseLogs: [`[timeout ${REQUEST_TIMEOUT_MS / 1000}s]`] },
      };
    if (error instanceof TRPCFetcherError) {
      const errorMessage = (error.message || '').slice(0, 300);
      const isTransient = error.httpStatus === 503 || error.httpStatus === 429;
      return {
        collector, verboseLogs, debugRequestBody,
        fatalResult: {
          outcome: isTransient ? 'blocked' : 'fail',
          httpStatus: error.httpStatus, errorCategory: error.category, errorMessage,
          verboseLogs: [`[${error.category}${error.httpStatus ? ` ${error.httpStatus}` : ''}] ${errorMessage}`],
        },
      };
    }
    const errorMessage = (error?.message || String(error)).slice(0, 300);
    return {
      collector, verboseLogs, debugRequestBody,
      fatalResult: {
        outcome: 'error', errorCategory: 'exception', errorMessage,
        verboseLogs: [`Exception: ${errorMessage}`],
      },
    };
  }
}

/**
 * Check whether the collector captured a valid function call matching the probe's expectations.
 * Pushes a descriptive line into `verboseLogs` on success (for consistent output) or on failure.
 */
function _checkFunctionCall(
  collector: SweepCollectorTransmitter,
  probe: ToolProbeDefinition,
  verboseLogs: string[],
): Pick<TestResult, 'outcome' | 'errorMessage'> {
  if (!collector.hasFnInvocation) {
    const preview = collector.hasText
      ? (collector.text.length > 120 ? collector.text.slice(0, 120) + '...' : collector.text)
      : '(no text)';
    verboseLogs.push(`No function call; text: "${preview}"`);
    return { outcome: 'fail', errorMessage: 'no function call emitted' };
  }
  if (collector.firstFnName !== probe.expectedFunctionName) {
    verboseLogs.push(`Wrong function name: "${collector.firstFnName}" (expected "${probe.expectedFunctionName}")`);
    return { outcome: 'fail', errorMessage: `wrong function name: ${collector.firstFnName}` };
  }
  let parsedArgs: any;
  try {
    parsedArgs = JSON.parse(collector.firstFnArgs || '{}');
  } catch {
    verboseLogs.push(`Unparseable args: ${collector.firstFnArgs.slice(0, 120)}`);
    return { outcome: 'fail', errorMessage: 'unparseable function args' };
  }
  if (probe.validateArgs && !probe.validateArgs(parsedArgs)) {
    verboseLogs.push(`Args validation failed: ${JSON.stringify(parsedArgs).slice(0, 120)}`);
    return { outcome: 'fail', errorMessage: 'args failed validation' };
  }
  verboseLogs.push(`-> ${probe.expectedFunctionName}(${JSON.stringify(parsedArgs).slice(0, 120)})`);
  return { outcome: 'pass', errorMessage: null };
}

/**
 * Probe a model by invoking it with a function-call tool and classifying the response.
 * For plain probes (no `roundtrip`): pass requires a valid tool call from turn 1.
 * For round-trip probes: also injects a canned tool_response and runs turn 2, requiring coherent text that
 * contains at least one of `signalTokens` (proving the model consumed the injected tool result).
 */
async function testToolProbe(
  access: AixAPI_Access,
  modelId: string,
  probe: ToolProbeDefinition,
  maxTokens: number,
  baseModelOverrides: Partial<AixAPI_Model> | undefined,
): Promise<TestResult> {
  const startTime = Date.now();
  const baseModel = createBaseModel(modelId, maxTokens);
  const model: AixAPI_Model = { ...baseModel, ...baseModelOverrides };
  const debugRequestAixModel = JSON.stringify(model);

  // Turn 1 request
  const turn1Request: AixAPIChatGenerate_Request = {
    systemMessage: null,
    chatSequence: [{ role: 'user' as const, parts: [{ pt: 'text' as const, text: probe.userPrompt }] }],
    tools: probe.tools,
    toolsPolicy: probe.toolsPolicy,
  };

  const turn1 = await _dispatchAndCollect(access, model, turn1Request, `ToolProbe-${probe.name}-${probe.passValue}-t1`,
    probe.preflightFail ? (body) => probe.preflightFail!(body, access.dialect) : undefined);

  const makeResult = (fields: Omit<TestResult, 'sweepName' | 'paramValue' | 'debugRequestAixModel' | 'debugRequestBody'>, debugBody?: string): TestResult => ({
    sweepName: probe.name,
    paramValue: probe.passValue,
    debugRequestAixModel,
    debugRequestBody: debugBody ?? turn1.debugRequestBody,
    ...fields,
  });

  if (turn1.fatalResult) {
    return makeResult({ ...turn1.fatalResult, durationMs: Date.now() - startTime });
  }

  // Turn 1 function-call classification
  const fcCheck = _checkFunctionCall(turn1.collector, probe, turn1.verboseLogs);
  if (fcCheck.outcome !== 'pass') {
    return makeResult({ ...fcCheck, verboseLogs: turn1.verboseLogs, durationMs: Date.now() - startTime });
  }

  // Single-turn probe: done
  if (!probe.roundtrip) {
    return makeResult({
      outcome: 'pass',
      errorMessage: null,
      verboseLogs: turn1.verboseLogs,
      durationMs: Date.now() - startTime,
    });
  }

  // Round-trip: build turn 2 with the assistant's call + an injected tool_response (both in one model message)
  const toolCallId = turn1.collector.firstFnId || 'probe_call_1';
  const fnName = turn1.collector.firstFnName!;
  const fnArgs = turn1.collector.firstFnArgs || '{}';

  // Gemini 3+ requires a real thought_signature on echoed-back functionCall parts (error: MISSING_THOUGHT_SIGNATURE).
  // We ONLY echo a signature we actually captured from turn 1 - never a fabricated/bypass value - so failures
  // reflect real provider behavior. Non-Gemini dialects ignore _vnd.gemini, so this is harmless cross-vendor.
  const toolInvocationPart = {
    pt: 'tool_invocation' as const,
    id: toolCallId,
    invocation: { type: 'function_call' as const, name: fnName, args: fnArgs },
    ...(turn1.collector.geminiThoughtSignature ? { _vnd: { gemini: { thoughtSignature: turn1.collector.geminiThoughtSignature } } } : {}),
  };

  const turn2Request: AixAPIChatGenerate_Request = {
    systemMessage: null,
    chatSequence: [
      { role: 'user' as const, parts: [{ pt: 'text' as const, text: probe.userPrompt }] },
      {
        role: 'model' as const,
        parts: [
          toolInvocationPart,
          { pt: 'tool_response' as const, id: toolCallId, response: { type: 'function_call' as const, name: fnName, result: probe.roundtrip.cannedResult } },
        ],
      },
    ],
    tools: probe.tools,
    toolsPolicy: probe.toolsPolicy,
  };

  const turn2 = await _dispatchAndCollect(access, model, turn2Request, `ToolProbe-${probe.name}-${probe.passValue}-t2`);
  const combinedLogs = [...turn1.verboseLogs, ...turn2.verboseLogs];

  if (turn2.fatalResult) {
    return makeResult(
      { ...turn2.fatalResult, verboseLogs: combinedLogs, durationMs: Date.now() - startTime },
      turn2.debugRequestBody,
    );
  }

  // Turn 2 classification: must produce coherent text that uses the tool result
  if (turn2.collector.hasFnInvocation) {
    combinedLogs.push('Turn 2 re-emitted a function call (loop, not answering)');
    return makeResult({
      outcome: 'fail',
      errorMessage: 'loop: re-emitted fn call in turn 2',
      verboseLogs: combinedLogs,
      durationMs: Date.now() - startTime,
    }, turn2.debugRequestBody);
  }
  if (!turn2.collector.hasText) {
    combinedLogs.push('Turn 2 emitted no text');
    return makeResult({
      outcome: 'fail',
      errorMessage: 'no text in turn 2',
      verboseLogs: combinedLogs,
      durationMs: Date.now() - startTime,
    }, turn2.debugRequestBody);
  }
  const lowerText = turn2.collector.text.toLowerCase();
  const hasSignal = probe.roundtrip.signalTokens.some(tok => lowerText.includes(tok.toLowerCase()));
  if (!hasSignal) {
    combinedLogs.push(`Turn 2 missing signals [${probe.roundtrip.signalTokens.join(',')}]: "${turn2.collector.text.slice(0, 120)}"`);
    return makeResult({
      outcome: 'fail',
      errorMessage: `turn 2 text missing tool-response signals (${probe.roundtrip.signalTokens.join('|')})`,
      verboseLogs: combinedLogs,
      durationMs: Date.now() - startTime,
    }, turn2.debugRequestBody);
  }

  combinedLogs.push(`Turn 2: "${turn2.collector.text.slice(0, 120)}"`);
  return makeResult({
    outcome: 'pass',
    errorMessage: null,
    verboseLogs: combinedLogs,
    durationMs: Date.now() - startTime,
  }, turn2.debugRequestBody);
}


// ============================================================================
// Bisect Sweep Execution
// ============================================================================

async function executeBisectSweep(
  access: AixAPI_Access,
  modelId: string,
  sweepDef: SweepDefinition<SweepValue>,
  maxTokens: number,
  mergedOverrides: Partial<AixAPI_Model> | undefined,
  delay: number,
): Promise<TestResult[]> {
  const precision = sweepDef.bisectPrecision ?? 1;
  let low = sweepDef.values[0] as number;
  let high = sweepDef.values[1] as number;
  const results: TestResult[] = [];

  // Test endpoints first
  const lowResult = await testParameterValue(access, modelId, sweepDef, low, maxTokens, mergedOverrides);
  results.push(lowResult);
  printProbeResultInline(lowResult);
  if (delay > 0) await sleep(delay);

  const highResult = await testParameterValue(access, modelId, sweepDef, high, maxTokens, mergedOverrides);
  results.push(highResult);
  printProbeResultInline(highResult);
  if (delay > 0) await sleep(delay);

  // Binary search for the boundary between pass and fail
  if (lowResult.outcome === 'pass' && highResult.outcome !== 'pass') {
    let lo = low, hi = high;
    while (hi - lo > precision) {
      const mid = Math.round(((lo + hi) / 2) * 1e6) / 1e6;
      const midResult = await testParameterValue(access, modelId, sweepDef, mid, maxTokens, mergedOverrides);
      results.push(midResult);
      printProbeResultInline(midResult);
      if (delay > 0) await sleep(delay);

      if (midResult.outcome === 'pass')
        lo = mid;
      else
        hi = mid;
    }
    console.log(`  ${COLORS.dim}bisect boundary: ~${lo}${COLORS.reset}`);
  } else if (lowResult.outcome !== 'pass' && highResult.outcome === 'pass') {
    let lo = low, hi = high;
    while (hi - lo > precision) {
      const mid = Math.round(((lo + hi) / 2) * 1e6) / 1e6;
      const midResult = await testParameterValue(access, modelId, sweepDef, mid, maxTokens, mergedOverrides);
      results.push(midResult);
      printProbeResultInline(midResult);
      if (delay > 0) await sleep(delay);

      if (midResult.outcome === 'pass')
        hi = mid;
      else
        lo = mid;
    }
    console.log(`  ${COLORS.dim}bisect boundary: ~${hi}${COLORS.reset}`);
  }

  return results;
}


// ============================================================================
// Output Formatting
// ============================================================================

function printProbeResultInline(result: TestResult): void {
  // ✅ pass, ❌ fail (http/rejected), ❓ blocked (503/429 transient), ✂️ truncated (out-of-tokens), ⚠️ error (exception)
  // For null values (undefined in API), use dim ✓ instead of green ✅
  const isUndefined = result.paramValue === null;
  const symbol =
    result.outcome === 'pass' ? (isUndefined ? COLORS.dim + '✓ ' : COLORS.green + '✅ ') :
      result.outcome === 'fail' ? COLORS.red + '❌ ' :
        result.outcome === 'blocked' ? COLORS.yellow + '❓ ' :
          result.outcome === 'truncated' ? COLORS.magenta + '✂️ ' :
            COLORS.yellow + '⚠️ ';
  const displayValue = isUndefined ? '(none)' : String(result.paramValue);
  const statusSuffix = result.httpStatus ? `:${result.httpStatus}` : '';
  process.stdout.write(`${symbol}(${displayValue}${statusSuffix})${COLORS.reset} `);
}

function printSweepSummary(results: VendorSweepResult[]): void {
  const date = new Date().toISOString().slice(0, 10); // yyyy-mm-dd
  console.log(`\n${COLORS.bright}${COLORS.cyan}=== SWEEP SUMMARY (${date}) ===${COLORS.reset}\n`);

  for (const vendor of results) {
    console.log(`${COLORS.bright}${vendor.vendorName}${COLORS.reset} (${vendor.dialect})`);

    for (const model of vendor.models) {
      console.log(`  ${COLORS.bright}${model.modelId}${COLORS.reset} ${COLORS.dim}(${model.modelLabel})${COLORS.reset}`);

      // Group results by sweep name
      const bySweep = new Map<string, TestResult[]>();
      for (const r of model.results) {
        if (!bySweep.has(r.sweepName)) bySweep.set(r.sweepName, []);
        bySweep.get(r.sweepName)!.push(r);
      }

      for (const [sweepName, sweepResults] of bySweep) {
        const formatValue = (v: SweepValue) => v === null ? '<null>' : String(v);
        const passed = sweepResults.filter(r => r.outcome === 'pass').map(r => formatValue(r.paramValue));
        const failed = sweepResults.filter(r => r.outcome === 'fail').map(r => formatValue(r.paramValue));
        const blocked = sweepResults.filter(r => r.outcome === 'blocked').map(r => formatValue(r.paramValue));
        const truncated = sweepResults.filter(r => r.outcome === 'truncated').map(r => formatValue(r.paramValue));
        const errored = sweepResults.filter(r => r.outcome === 'error').map(r => formatValue(r.paramValue));

        // Skip sweeps with no passing values and no blocked values (don't clutter output with definitive failures)
        if (passed.length === 0 && blocked.length === 0)
          continue;

        // Check for neutered sweeps (only default/no-op values passed)
        const passingRawValues = sweepResults.filter(r => r.outcome === 'pass').map(r => r.paramValue);
        if (isSweepNeutered(sweepName, passingRawValues)) {
          console.log(`    ${sweepName.padEnd(26)} ${COLORS.dim}~neutered~ [${passed.join(', ')}]${COLORS.reset}`);
          continue;
        }

        const parts: string[] = [];
        // Show passing values
        if (passed.length) parts.push(`${COLORS.green}✅ [${passed.join(', ').replace('0, 0.5, 1, 1.5, 2', '0..2')}]${COLORS.reset}`);
        // Only show other categories if some values passed or blocked (to show which didn't)
        if (truncated.length) parts.push(`${COLORS.magenta}✂️ [${truncated.join(', ')}]${COLORS.reset}`);
        if (blocked.length) parts.push(`${COLORS.yellow}❓ [${blocked.join(', ')}]${COLORS.reset}`);
        if (failed.length) parts.push(`${COLORS.red}❌ [${failed.join(', ')}]${COLORS.reset}`);
        if (errored.length) parts.push(`${COLORS.yellow}⚠️ [${errored.join(', ')}]${COLORS.reset}`);

        console.log(`    ${sweepName.padEnd(26)} ${parts.join(' | ')}`);
      }
    }
    console.log('');
  }
}


// ============================================================================
// Results File (per-dialect: llm-{dialect}-parameters-sweep.json)
// ============================================================================

// Results file format: dialect -> model -> sweep -> passing values
type DialectReultsByModel = Record<string, ModelResultsBySweep>;
type ModelResultsBySweep = Record<string, SweepValue[]>;

function getResultsFilePath(dialect: string): string {
  const scriptDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
  return path.join(scriptDir, `llm-${dialect}-parameters-sweep.json`);
}

function loadExistingDialectResults(filePath: string): DialectReultsByModel | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(content);
    // Strip metadata keys (starting with '_')
    const results: DialectReultsByModel = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!key.startsWith('_') && typeof value === 'object' && value !== null)
        results[key] = value as ModelResultsBySweep;
    }
    return results;
  } catch {
    return null;
  }
}

function saveDialectResults(dialect: string, dialectResults: DialectReultsByModel, evaluatedSweeps: string[], modelFilter?: string, mergeModels?: boolean, partialSweeps?: boolean): void {
  const filePath = getResultsFilePath(dialect);

  // [2026-07-11] Filtered scans never overwrite: a partial model set would clobber the full results file - and the
  // default vendor filters make every standalone scan partial. Overwrite remains for full unfiltered scans only.
  if (!mergeModels && modelFilter && fs.existsSync(filePath)) {
    console.log(`${COLORS.yellow}Filtered scan over an existing results file -> auto-enabling --merge-models (run unfiltered to rebuild from scratch)${COLORS.reset}`);
    mergeModels = true;
  }

  // When --merge-models, shallow-merge new model entries into existing file
  if (mergeModels) {
    const existing = loadExistingDialectResults(filePath);
    if (existing) {
      const newModelIds = Object.keys(dialectResults);
      const updatedCount = newModelIds.filter(id => id in existing).length;
      const addedCount = newModelIds.length - updatedCount;
      // Merge preserving scan order: new models first (in scan order), then remaining old models
      // [2026-07-11] Sweep-filtered scans DEEP-merge per model (keys knowingly partial: replacing the whole entry
      // silently dropped keys the run didn't probe - how 'fn' data was lost); full-sweep scans replace the whole
      // entry, so capabilities a model genuinely lost don't linger as stale keys.
      const merged: DialectReultsByModel = {};
      for (const id of newModelIds)
        merged[id] = partialSweeps ? { ...existing[id], ...dialectResults[id] } : dialectResults[id];
      for (const id of Object.keys(existing)) {
        if (!(id in merged))
          merged[id] = existing[id];
      }
      dialectResults = merged;
      console.log(`${COLORS.dim}Merging into existing file (${Object.keys(existing).length} existing, ${updatedCount} updated, ${addedCount} added -> ${Object.keys(dialectResults).length} total)${COLORS.reset}`);
    }
  }

  // Preserve scan order for model keys; sort sweep keys alphabetically within each model
  const sorted: DialectReultsByModel = {};
  for (const model of Object.keys(dialectResults)) {
    sorted[model] = {};
    for (const sweep of Object.keys(dialectResults[model]).sort()) {
      sorted[model][sweep] = dialectResults[model][sweep];
    }
  }
  // Custom JSON formatting: keep value arrays on single lines
  const placeholder = '___ARRAY___';
  const arrays: string[] = [];
  const withPlaceholders = JSON.stringify(sorted, (_, value) => {
    // Collapse arrays of primitives (typeof null === 'object', so check explicitly)
    if (Array.isArray(value) && (value.length === 0 || value[0] === null || typeof value[0] !== 'object')) {
      arrays.push(JSON.stringify(value));
      return placeholder + (arrays.length - 1);
    }
    return value;
  }, 2);
  const jsonBody = withPlaceholders.replace(/"___ARRAY___(\d+)"/g, (_, idx) => arrays[parseInt(idx)]);
  // Insert header comments after opening brace
  const comment1 = '"_comment": "API-validated parameter values. null=undefined/missing. Values are tested and working. Note: temperature is continuous, not discrete.",';
  const comment2 = `"_evaluated": "Evaluated: ${evaluatedSweeps.sort().join(', ')}. If missing, the parameter is not supported by that model.",`;
  const comment3 = modelFilter ? `"_modelFilter": ${JSON.stringify(modelFilter)},` : '';
  const comments = [comment1, comment2, comment3].filter(Boolean).join('\n  ');
  const json = jsonBody.replace(/^\{\n {2}/, '{\n  ' + comments + '\n  ');
  fs.writeFileSync(filePath, json + '\n', 'utf-8');
  console.log(`${COLORS.dim}Results saved to: ${filePath}${COLORS.reset}`);
}

function vendorResultToDialectResults(vendorResult: VendorSweepResult): DialectReultsByModel {
  const dialectResults: DialectReultsByModel = {};

  for (const model of vendorResult.models) {
    const modelResults: ModelResultsBySweep = {};

    // Group results by sweep name
    const bySweep = new Map<string, TestResult[]>();
    for (const r of model.results) {
      if (!bySweep.has(r.sweepName)) bySweep.set(r.sweepName, []);
      bySweep.get(r.sweepName)!.push(r);
    }

    // Sweeps that become "tools" when fully supported
    const toolSweeps = ['oai-image-generation', 'oai-web-search'];
    const tools: string[] = [];
    const xaiToolSweeps = ['xai-web-search'];
    const xaiTools: string[] = [];

    // Extract passing values for each sweep (skip if none passed)
    for (const [sweepName, sweepResults] of bySweep) {
      // [2026-07-10] For value sweeps, 'truncated' (out-of-tokens) counts as acceptance: the API took the value and
      // generated past our token cap - excluding it punched fake holes in ranges (e.g. temperature [0,0.5,2] missing
      // 1/1.5). Capability probes (fn) are excluded: a truncated roundtrip is genuinely inconclusive.
      const truncatedIsPass = SWEEP_DEFINITIONS.some(s => s.name === sweepName);
      const passingValues = sweepResults
        .filter(r => r.outcome === 'pass' || (truncatedIsPass && r.outcome === 'truncated'))
        .map(r => r.paramValue);
      if (passingValues.length === 0)
        continue;

      // Skip neutered sweeps (only default/no-op values passed)
      if (isSweepNeutered(sweepName, passingValues))
        continue;

      // Special case: tool sweeps with full support -> add to tools array
      if (toolSweeps.includes(sweepName) && passingValues.length === sweepResults.length) {
        tools.push(sweepName);
        continue;
      }
      if (xaiToolSweeps.includes(sweepName) && passingValues.length === sweepResults.length) {
        xaiTools.push(sweepName);
        continue;
      }

      // Special case: temperature with contiguous range from 0 -> use range [min, max]
      const collapsibleNumberRanges = [
        'temperature',
        // provider-specific
        'ant-thinking-budget',
        'gemini-thinking-budget',
        'oai-temperature-think-high', 'oai-temperature-think-none',
      ];
      if (collapsibleNumberRanges.includes(sweepName)) {
        const numericPassing = passingValues.filter((v): v is number => typeof v === 'number').sort((a, b) => a - b);
        const numericTested = sweepResults.map(r => r.paramValue).filter((v): v is number => typeof v === 'number').sort((a, b) => a - b);
        // Check if passing values form a contiguous prefix of tested values (no gaps)
        const isContiguousFromStart = numericPassing.length >= 2 &&
          numericPassing.every((v, i) => v === numericTested[i]);
        if (isContiguousFromStart) {
          modelResults[`${sweepName}-range`] = [numericPassing[0], numericPassing[numericPassing.length - 1]];
          continue;
        }
      }

      modelResults[sweepName] = passingValues;
    }

    // Add tools array if non-empty
    if (tools.length > 0)
      modelResults['tools'] = tools.sort();
    if (xaiTools.length > 0)
      modelResults['xai-tools'] = xaiTools.sort();

    dialectResults[model.modelId] = modelResults;
  }

  return dialectResults;
}

function saveAllResults(allResults: VendorSweepResult[], mergeModels?: boolean, partialSweeps?: boolean): void {
  for (const vendorResult of allResults) {
    if (vendorResult.models.length === 0) continue;
    // Collect all evaluated sweep names for this dialect
    const evaluatedSweeps = new Set<string>();
    for (const model of vendorResult.models) {
      for (const result of model.results) {
        evaluatedSweeps.add(result.sweepName);
      }
    }
    const dialectResults = vendorResultToDialectResults(vendorResult);
    saveDialectResults(vendorResult.dialect, dialectResults, [...evaluatedSweeps], vendorResult.modelFilter, mergeModels, partialSweeps);
  }
}


// ============================================================================
// Config Loading
// ============================================================================

function loadSweepConfig(configPath: string): SweepConfigFile {
  const fullPath = path.resolve(configPath);
  if (!fs.existsSync(fullPath))
    throw new Error(`Configuration file not found: ${fullPath}`);

  try {
    const content = fs.readFileSync(fullPath, 'utf-8');
    const parsed = JSON.parse(content);

    // Support both old format (flat Record<string, AixAPI_Access>) and new format (SweepConfig)
    if (parsed.vendors) {
      return parsed as SweepConfigFile;
    }

    // Legacy: flat Record<string, AixAPI_Access>
    const vendors: Record<string, SweepConfigFile_Vendor> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (key.startsWith('_')) continue;
      if (typeof value === 'object' && value !== null && 'dialect' in value)
        vendors[key] = { access: value as AixAPI_Access };
    }
    return { vendors };
  } catch (error: any) {
    throw new Error(`Failed to parse configuration: ${error.message}`);
  }
}

function createSingleVendorConfig(dialect: string, key: string, host?: string): SweepConfigFile {
  let access: AixAPI_Access;

  switch (dialect) {
    case 'openai':
    case 'alibaba':
    case 'azure':
    case 'deepseek':
    case 'groq':
    case 'lmstudio':
    case 'localai':
    case 'metaai':
    case 'mistral':
    case 'moonshot':
    case 'openrouter':
    case 'perplexity':
    case 'togetherai':
    case 'xai':
      access = {
        dialect: dialect as any,
        oaiKey: key,
        oaiOrg: '',
        oaiHost: host || '',
      } as any;
      break;

    case 'anthropic':
      access = {
        dialect: 'anthropic',
        anthropicKey: key,
        anthropicHost: host || null,
      } as any;
      break;

    case 'gemini':
      access = {
        dialect: 'gemini',
        geminiKey: key,
        geminiHost: host || '',
        minSafetyLevel: 'HARM_BLOCK_THRESHOLD_UNSPECIFIED',
      } as any;
      break;

    case 'ollama':
      access = {
        dialect: 'ollama',
        ollamaHost: host || 'http://127.0.0.1:11434',
      } as any;
      break;

    default:
      throw new Error(`Unsupported dialect: ${dialect}`);
  }

  return { vendors: { [dialect]: { access } } };
}


// ============================================================================
// CLI Argument Parsing
// ============================================================================

function printUsage(): void {
  console.log(`
${COLORS.bright}LLM Parameter Sweep Tool${COLORS.reset}

Tests which parameter values are accepted by LLM vendor APIs.

${COLORS.bright}Usage:${COLORS.reset}
  sweep.ts --config <path>                  Use JSON config file
  sweep.ts --dialect <name> --key <key>     Test a single vendor

${COLORS.bright}Options:${COLORS.reset}
  --config <path>       JSON config file (SweepConfig or Record<string, AixAPI_Access>)
  --dialect <name>      Vendor dialect (openai, anthropic, gemini, xai, openrouter, ...)
  --key <key>           API key for single vendor
  --host <url>          Custom host for single vendor
  --model-filter <re>   Regex to filter model IDs
  --sweep-filter <csv>  Comma-separated sweep names to run
  --delay <ms>          Delay between sweeps (default: 1000). In --sequential mode, delay between values.
  --max-models <n>      Max models to test per vendor (default: 100)
  --sequential          Run value tests sequentially (default: parallel)
  --merge-models        Merge new models into existing JSON file (default: overwrite)
  --verbose             Show detailed log messages below each sweep line
  --debug               Print request body before each probe
  --include-symlinks    Include symlink models (excluded by default)
  --dry-run             Print what would be tested without sending requests
  --help                Show this help

${COLORS.bright}Config file format (SweepConfig):${COLORS.reset}
  {
    "delayMs": 1000,
    "maxTokens": 128,
    "vendors": {
      "openai": {
        "access": { "dialect": "openai", "oaiKey": "sk-...", "oaiOrg": "", "oaiHost": "" },
        "sweeps": ["temperature", "oai-reasoning-effort", "oai-verbosity"],
        "modelFilter": "gpt-4o",
        "baseModelOverrides": {}
      }
    }
  }

  Sweeps are referenced by name from the built-in definitions (see below).
  If "sweeps" is omitted, all applicable sweeps for the dialect are run.

${COLORS.bright}Available built-in sweeps:${COLORS.reset}
${SWEEP_DEFINITIONS.map(s => {
    const dialects = s.applicability.type === 'all'
      ? `${COLORS.green}all${COLORS.reset}`
      : s.applicability.dialects.map(d => `${COLORS.magenta}${d}${COLORS.reset}`).join(', ');
    return `  ${COLORS.cyan}${s.name.padEnd(26)}${COLORS.reset} ${s.description} [${dialects}]`;
  }).join('\n')}

${COLORS.bright}Available tool probes:${COLORS.reset}
${TOOL_PROBE_DEFINITIONS.map(p => {
    const dialects = p.applicability.type === 'all'
      ? `${COLORS.green}all${COLORS.reset}`
      : p.applicability.dialects.map(d => `${COLORS.magenta}${d}${COLORS.reset}`).join(', ');
    return `  ${COLORS.cyan}${p.name.padEnd(26)}${COLORS.reset} ${p.description} [${dialects}]`;
  }).join('\n')}
  ${COLORS.dim}Probes share the --sweep-filter namespace. e.g. --sweep-filter fn runs only the fn probe.${COLORS.reset}

${COLORS.bright}Examples:${COLORS.reset}
  # Test temperature on a single OpenAI model
  sweep.sh --dialect openai --key sk-... --model-filter "gpt-4o-mini" --max-models 1 --sweep-filter temperature

  # Full sweep on Gemini
  sweep.sh --dialect gemini --key ... --model-filter "gemini-2" --max-models 2

  # Dry run (no API calls)
  sweep.sh --dialect openai --key sk-... --dry-run

  # Multi-vendor via config file with custom sweeps
  sweep.sh --config ./sweep-config.json --sweep-filter temperature,oai-reasoning-effort
`);
}

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const options: CliOptions = {
    delay: 1000,
    maxModels: 100,
    verbose: false,
    debug: false,
    includeSymlinks: false,
    dryRun: false,
    sequential: false,
    mergeModels: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case '--config':
      case '-c':
        options.config = args[++i];
        break;
      case '--dialect':
      case '-d':
        options.dialect = args[++i];
        break;
      case '--key':
        options.key = args[++i];
        break;
      case '--host':
        options.host = args[++i];
        break;
      case '--model-filter':
      case '-m':
        options.modelFilter = args[++i];
        break;
      case '--sweep-filter':
        options.sweepFilter = args[++i];
        break;
      case '--delay':
        options.delay = parseInt(args[++i], 10);
        break;
      case '--max-models':
        options.maxModels = parseInt(args[++i], 10);
        break;
      case '--verbose':
      case '-v':
        options.verbose = true;
        break;
      case '--debug':
        options.debug = true;
        break;
      case '--include-symlinks':
        options.includeSymlinks = true;
        break;
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--sequential':
        options.sequential = true;
        break;
      case '--merge-models':
        options.mergeModels = true;
        break;
      case '--help':
        printUsage();
        process.exit(0);
        break;
      default:
        console.error(`${COLORS.red}Unknown argument: ${arg}${COLORS.reset}`);
        process.exit(1);
    }
  }

  // Auto-detect sweep-config.json when no explicit config and no standalone dialect+key
  if (!options.config && !(options.dialect && options.key)) {
    const scriptDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
    const defaultConfig = path.join(scriptDir, 'sweep-config.json');
    if (fs.existsSync(defaultConfig)) {
      options.config = defaultConfig;
      console.log(`${COLORS.dim}Auto-detected config: ${defaultConfig}${COLORS.reset}`);
    } else {
      console.error(`${COLORS.red}Error: Either --config/-c or (--dialect/-d and --key) required${COLORS.reset}`);
      printUsage();
      process.exit(1);
    }
  }

  return options;
}


// ============================================================================
// Utilities
// ============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}


// ============================================================================
// Main Sweep Loop
// ============================================================================

async function runSweep(
  sweepConfig: SweepConfigFile,
  options: CliOptions,
): Promise<VendorSweepResult[]> {
  const allResults: VendorSweepResult[] = [];
  // [2026-07-11] fallback raised 128 -> 1024: reasoning models burned a 128-token budget before completing probes,
  // truncating fn (capability lost on merge). For fn-grade scans prefer the config's per-vendor baseModelOverrides (4096).
  const maxTokens = sweepConfig.maxTokens ?? 1024;
  const globalDelay = sweepConfig.delayMs ?? options.delay;

  for (const [vendorName, vendorConfig] of Object.entries(sweepConfig.vendors)) {
    const access = vendorConfig.access;

    // Filter by --dialect CLI arg
    if (options.dialect && access.dialect !== options.dialect)
      continue;

    console.log(`\n${COLORS.bright}${COLORS.cyan}=== ${vendorName.toUpperCase()} (${access.dialect}) ===${COLORS.reset}\n`);

    // 1. List models for this vendor
    let models: ModelDescriptionSchema[];
    try {
      ({ models } = await listModelsRunDispatch(access));
      // print first...last
      console.log(`  Found ${COLORS.bright}${models.length}${COLORS.reset} models: ${models.length > 2 ? models[0].id + ' ... ' + models[models.length - 1].id : models.map(m => m.id).join(', ')}`);
    } catch (error: any) {
      console.log(`  ${COLORS.red}Failed to list models: ${error.message}${COLORS.reset}`);
      continue;
    }

    if (models.length === 0) {
      console.log(`  ${COLORS.yellow}No models found, skipping${COLORS.reset}`);
      continue;
    }

    // 2. Filter out symlink models (unless --include-symlinks)
    if (!options.includeSymlinks) {
      const beforeCount = models.length;
      models = models.filter(m => !m.label.includes('🔗'));
      if (models.length < beforeCount)
        console.log(`  Excluded ${beforeCount - models.length} symlink models`);
    }

    // 2b. Filter out duplicate models with idVariant (keep base model, or first variant if no base)
    {
      // const beforeCount = models.length;
      // Sort so base models (no idVariant) come before variants
      models.sort((a, b) => (a.idVariant ? 1 : 0) - (b.idVariant ? 1 : 0));
      const seenIds = new Set<string>();
      const excludedVariants: string[] = [];
      models = models.filter(m => {
        if (seenIds.has(m.id)) {
          if (m.idVariant) excludedVariants.push(`${m.id}::${m.idVariant}`);
          return false;
        }
        seenIds.add(m.id);
        return true;
      });
      if (excludedVariants.length > 0)
        console.log(`  Excluded ${excludedVariants.length} variant models: ${COLORS.dim}${excludedVariants.join(', ')}${COLORS.reset}`);
    }

    // 3. Filter models by: vendor config modelFilter (prefix match), then CLI --model-filter (regex)
    // No config filter AND no CLI filter -> per-dialect default (e.g. openai: current-gen only, no gpt-4/3.5 era)
    const vendorModelFilter = vendorConfig.modelFilter
      ?? (!options.modelFilter ? DEFAULT_VENDOR_MODEL_FILTERS[access.dialect] : undefined);
    if (vendorModelFilter) {
      const prefixes = Array.isArray(vendorModelFilter) ? vendorModelFilter : [vendorModelFilter];
      models = models.filter(m => prefixes.some(p => m.id.startsWith(p)));
      console.log(`  Vendor filter [${prefixes.join(', ')}] -> ${COLORS.bright}${models.length}${COLORS.reset} models`);
    }

    if (options.modelFilter) {
      const re = new RegExp(options.modelFilter, 'i');
      models = models.filter(m => re.test(m.id) || re.test(m.label));
      console.log(`  CLI filter "${options.modelFilter}" -> ${COLORS.bright}${models.length}${COLORS.reset} models`);
    }

    // 4. Cap to maxModels
    if (models.length > options.maxModels) {
      models = models.slice(0, options.maxModels);
      console.log(`  Capped to first ${options.maxModels} models`);
    }

    // 5. Determine applicable sweeps (always from SWEEP_DEFINITIONS)
    let applicableSweeps: SweepDefinition<any>[];
    if (vendorConfig.sweeps && vendorConfig.sweeps.length > 0) {
      // Use named sweeps from config, looked up in SWEEP_DEFINITIONS
      applicableSweeps = [];
      for (const sweepName of vendorConfig.sweeps) {
        const sweep = SWEEP_DEFINITIONS.find(s => s.name === sweepName);
        if (sweep)
          applicableSweeps.push(sweep);
        else if (!TOOL_PROBE_DEFINITIONS.find(p => p.name === sweepName)) // probe names are valid, handled separately
          console.warn(`  ${COLORS.yellow}Warning: Unknown sweep "${sweepName}" - skipping${COLORS.reset}`);
      }
    } else {
      // Use built-in sweeps filtered by dialect
      applicableSweeps = SWEEP_DEFINITIONS.filter(s => {
        if (s.applicability.type === 'all') return true;
        return s.applicability.dialects.includes(access.dialect);
      });
    }

    // Further filter by --sweep-filter CLI arg
    if (options.sweepFilter) {
      const allowed = options.sweepFilter.split(',').map(x => x.trim());
      applicableSweeps = applicableSweeps.filter(s => allowed.includes(s.name));
    }

    // 5b. Determine applicable tool probes
    // Probes are ADDITIVE: they run by dialect applicability regardless of vendorConfig.sweeps
    // (which only controls parameter sweeps). Users opt out via --sweep-filter.
    let applicableProbes: ToolProbeDefinition[] = TOOL_PROBE_DEFINITIONS.filter(p =>
      p.applicability.type === 'all' || p.applicability.dialects.includes(access.dialect),
    );
    if (options.sweepFilter) {
      const allowed = options.sweepFilter.split(',').map(x => x.trim());
      applicableProbes = applicableProbes.filter(p => allowed.includes(p.name));
    }

    if (applicableSweeps.length === 0 && applicableProbes.length === 0) {
      console.log(`  ${COLORS.yellow}No applicable sweeps or probes for dialect: ${access.dialect}${COLORS.reset}`);
      continue;
    }
    const sweepLabels = applicableSweeps.map(s => COLORS.magenta + s.name + COLORS.reset);
    const probeLabels = applicableProbes.map(p => COLORS.cyan + p.name + COLORS.reset);
    console.log(`  Applicable: ${[...sweepLabels, ...probeLabels].join(', ')}`);

    // Build effective model filter string for JSON output
    const effectiveFilters: string[] = [];
    if (vendorModelFilter) {
      const prefixes = Array.isArray(vendorModelFilter) ? vendorModelFilter : [vendorModelFilter];
      effectiveFilters.push(...prefixes);
    }
    if (options.modelFilter)
      effectiveFilters.push(options.modelFilter);

    const vendorResult: VendorSweepResult = {
      vendorName,
      dialect: access.dialect,
      modelsAvailable: models.length,
      modelsTested: models.length,
      models: [],
      modelFilter: effectiveFilters.length > 0 ? effectiveFilters.join(', ') : undefined,
    };

    // 5. For each model
    const totalModels = models.length;
    for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
      const modelDesc = models[modelIndex];
      // Derive API routing overrides from the model's interfaces and ID
      const interfaceOverrides = modelOverridesFromInterfaces(modelDesc.interfaces);
      const idOverrides = modelOverridesFromId(modelDesc.id, access.dialect);
      const mergedOverrides: Partial<AixAPI_Model> = { ...interfaceOverrides, ...idOverrides, ...vendorConfig.baseModelOverrides };

      const apiTag = interfaceOverrides.vndOaiResponsesAPI ? 'OAI-Responses' : `${access.dialect}-chat`;
      const tempTag = interfaceOverrides.temperature === null ? ', no-temp' : '';
      const progressTag = `${modelIndex + 1}/${totalModels}`;
      console.log(`\n  ${COLORS.dim}[${progressTag}]${COLORS.reset} ${COLORS.bright}${COLORS.yellow}Model: ${modelDesc.id}${COLORS.reset} ${COLORS.dim}(${modelDesc.label}) [${apiTag}${tempTag}]${COLORS.reset}`);

      const modelResult: ModelSweepResult = {
        modelId: modelDesc.id,
        modelLabel: modelDesc.label,
        results: [],
      };

      // 6. For each applicable sweep
      for (const sweep of applicableSweeps) {
        process.stdout.write(`    ${sweep.name.padEnd(26)} `);

        const sweepResults: TestResult[] = [];

        if (sweep.mode === 'bisect') {
          // Binary search mode
          if (options.dryRun) {
            process.stdout.write(`${COLORS.dim}[bisect ${sweep.values[0]}..${sweep.values[1]}]${COLORS.reset}`);
          } else {
            const bisectResults = await executeBisectSweep(
              access, modelDesc.id, sweep, maxTokens, mergedOverrides,
              globalDelay,
            );
            sweepResults.push(...bisectResults);
          }
        } else {
          // 7. Enumerate mode: test each value in the sweep
          if (options.dryRun) {
            for (const value of sweep.values)
              process.stdout.write(`${COLORS.dim}[${String(value)}]${COLORS.reset} `);
          } else if (options.sequential) {
            // Sequential: test one value at a time with delay between values
            for (const value of sweep.values) {
              const result = await testParameterValue(access, modelDesc.id, sweep, value, maxTokens, mergedOverrides);
              sweepResults.push(result);
              printProbeResultInline(result);
              if (globalDelay > 0)
                await sleep(globalDelay);
            }
          } else {
            // Parallel (default): fire all requests at once, print results in order
            const sweepStartTime = Date.now();
            const results = await Promise.all(
              sweep.values.map(value =>
                testParameterValue(access, modelDesc.id, sweep, value, maxTokens, mergedOverrides),
              ),
            );
            const sweepElapsed = Date.now() - sweepStartTime;
            for (const result of results) {
              sweepResults.push(result);
              printProbeResultInline(result);
            }
            // Delay between sweeps only if elapsed < 2x delay (skip if requests already took long enough)
            if (globalDelay > 0 && sweepElapsed < globalDelay * 2) {
              const remainingDelay = Math.max(0, globalDelay - sweepElapsed);
              if (remainingDelay > 0)
                await sleep(remainingDelay);
            }
          }
        }

        modelResult.results.push(...sweepResults);
        console.log(''); // newline after sweep line

        // Debug/Verbose: print request bodies and log messages (responses/errors)
        if (options.debug || options.verbose)
          for (const r of sweepResults) {
            const printRequest = options.debug && r.debugRequestBody;
            const printLogs = options.verbose && r.verboseLogs.length > 0;
            const mayDim = r.outcome === 'pass' ? COLORS.dim : '';
            if (!printRequest && !printLogs)
              continue;
            process.stdout.write(`      ${mayDim}(${String(r.paramValue)})`);
            // NOTE: uncomment this to see the AixAPI_Model object being passed to the dispatcher
            // if (printRequest && r.debugRequestAixModel)
            //   process.stdout.write(` -> ${r.debugRequestAixModel}${COLORS.reset}\n      ${mayDim}    `);
            if (printRequest || (r.outcome !== 'pass' && r.debugRequestBody))
              process.stdout.write(` -> ${r.debugRequestBody}${COLORS.reset}\n      ${mayDim}    `);
            process.stdout.write(`${COLORS.cyan}${r.verboseLogs.join(' · ').trim()/*.replaceAll('\n',' · ')*/}${COLORS.reset}\n`);
          }

      }

      // 6b. For each applicable tool probe (runs after parameter sweeps for this model)
      for (const probe of applicableProbes) {
        process.stdout.write(`    ${probe.name.padEnd(26)} `);

        if (options.dryRun) {
          process.stdout.write(`${COLORS.dim}[probe:${probe.passValue}]${COLORS.reset}`);
          console.log('');
          continue;
        }

        const result = await testToolProbe(access, modelDesc.id, probe, maxTokens, mergedOverrides);
        modelResult.results.push(result);
        printProbeResultInline(result);
        if (globalDelay > 0)
          await sleep(globalDelay);
        console.log('');

        // Debug/Verbose output, same convention as sweeps
        if (options.debug || options.verbose) {
          const printRequest = options.debug && result.debugRequestBody;
          const printLogs = options.verbose && result.verboseLogs.length > 0;
          const mayDim = result.outcome === 'pass' ? COLORS.dim : '';
          if (printRequest || printLogs) {
            process.stdout.write(`      ${mayDim}(${String(result.paramValue)})`);
            if (printRequest || (result.outcome !== 'pass' && result.debugRequestBody))
              process.stdout.write(` -> ${result.debugRequestBody}${COLORS.reset}\n      ${mayDim}    `);
            process.stdout.write(`${COLORS.cyan}${result.verboseLogs.join(' · ').trim()}${COLORS.reset}\n`);
          }
        }
      }

      vendorResult.models.push(modelResult);
    }

    allResults.push(vendorResult);
  }

  return allResults;
}


// ============================================================================
// Entry Point
// ============================================================================

async function main(): Promise<void> {
  const options = parseArgs();

  // Load vendor config
  let sweepConfig: SweepConfigFile;
  if (options.config) {
    sweepConfig = loadSweepConfig(options.config);
  } else {
    sweepConfig = createSingleVendorConfig(options.dialect!, options.key!, options.host);
  }

  // Header
  const execMode = options.sequential ? 'sequential' : 'parallel';
  const delayDesc = options.sequential ? 'delay between values' : 'delay between sweeps';
  console.log(`${COLORS.bright}LLM Parameter Sweep Tool${COLORS.reset}`);
  console.log(`${COLORS.dim}Vendors: ${Object.keys(sweepConfig.vendors).join(', ')}${COLORS.reset}`);
  console.log(`${COLORS.dim}Mode: ${execMode} | ${delayDesc}: ${sweepConfig.delayMs ?? options.delay}ms | Max models/vendor: ${options.maxModels}${COLORS.reset}`);
  if (options.modelFilter) console.log(`${COLORS.dim}Model filter: ${options.modelFilter}${COLORS.reset}`);
  if (options.sweepFilter) console.log(`${COLORS.dim}Sweep filter: ${options.sweepFilter}${COLORS.reset}`);
  if (options.mergeModels) console.log(`${COLORS.dim}Merge mode: new models will be merged into existing JSON files${COLORS.reset}`);
  if (options.dryRun) console.log(`${COLORS.yellow}DRY RUN - no requests will be sent${COLORS.reset}`);

  // Run sweeps
  const results = await runSweep(sweepConfig, options);

  // Filter out models where all sweeps failed (no passing values)
  const excludedModels: string[] = [];
  for (const vendor of results) {
    vendor.models = vendor.models.filter(model => {
      const hasAnyPass = model.results.some(r => r.outcome === 'pass');
      if (!hasAnyPass) excludedModels.push(model.modelId);
      return hasAnyPass;
    });
  }
  if (excludedModels.length > 0) {
    console.log(`\n${COLORS.yellow}Excluded ${excludedModels.length} model(s) with no passing values:${COLORS.reset}`);
    console.log(`  ${COLORS.dim}${excludedModels.join(', ')}${COLORS.reset}`);
  }

  // Summary and save results
  if (!options.dryRun && results.some(v => v.models.length > 0)) {
    printSweepSummary(results);
    saveAllResults(results, options.mergeModels, !!options.sweepFilter);
  }

  console.log(`${COLORS.dim}Done.${COLORS.reset}`);
}

main().catch((error) => {
  console.error(`${COLORS.red}Fatal error: ${error.message}${COLORS.reset}`);
  if (error.stack) console.error(`${COLORS.dim}${error.stack}${COLORS.reset}`);
  process.exit(1);
});
