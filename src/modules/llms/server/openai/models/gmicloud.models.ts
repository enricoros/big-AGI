import { DModelInterfaceV1, LLM_IF_HOTFIX_NoStream, LLM_IF_OAI_Chat, LLM_IF_OAI_Fn, LLM_IF_OAI_PromptCaching, LLM_IF_OAI_Reasoning, LLM_IF_OAI_Vision } from '~/common/stores/llms/llms.types';

import type { ModelDescriptionSchema } from '../../llm.server.types';

import { wireGmiCloudListOutputSchema, wireGmiCloudModelSchema, type WireGmiCloudModel } from '../wiretypes/gmicloud.wiretypes';


// configuration
// [GMI Cloud, 2026-12-14] Serverless inference on https://api.gmi-serving.com/v1. The /v1/models listing carries
// context, per-token USD pricing (with long-context tiers) and quantization; v2.4 rows add caps and capabilities.
// Standard rows declare no capabilities, so they get Chat only - nothing here is inferred from model names.


function _isGmiHostLabel(host: string): boolean {
  const normalized = host.toLowerCase();
  return normalized === 'gmi-serving.com' || normalized.endsWith('.gmi-serving.com');
}

export function gmiCloudHeuristic(urlOrHost: string | undefined): boolean {
  if (!urlOrHost) return false;
  try {
    const url = new URL(/^https?:\/\//i.test(urlOrHost) ? urlOrHost : `https://${urlOrHost}`);
    if (_isGmiHostLabel(url.hostname)) return true;
    // proxy URLs embedding the upstream host as a path segment, e.g. https://gateway.example/proxy/api.gmi-serving.com/v1
    return url.pathname.split('/').some(segment => _isGmiHostLabel(segment));
  } catch {
    return false;
  }
}


type _Price = NonNullable<NonNullable<ModelDescriptionSchema['chatPrice']>['input']>;
type _WireTier = NonNullable<NonNullable<WireGmiCloudModel['pricing']>['overrides']>[number];
type _PriceField = 'prompt' | 'completion' | 'input_cache_read' | 'input_cache_write';
type _NormalizedTier = { minPromptTokens: number } & Partial<Record<_PriceField, number>>;

const _PRECISION_IN_DESC_RE = /\b(?:fp4|fp8|fp16|bf16|int4|int8|quantized)\b/i;

function _posInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function _nonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/** strict non-negative USD per token (string or number) -> USD per 1M tokens, rounded off fp noise */
function _perM(perToken: string | number | null | undefined): number | undefined {
  if (perToken === null || perToken === undefined) return undefined;
  let value: number;
  if (typeof perToken === 'number') {
    value = perToken;
  } else {
    const trimmed = perToken.trim();
    if (!trimmed) return undefined;
    value = Number(trimmed);
  }
  if (!Number.isFinite(value) || value < 0) return undefined;
  const scaled = value * 1_000_000;
  if (!Number.isFinite(scaled)) return undefined;
  const rounded = Math.round(scaled * 1e6) / 1e6;
  return Number.isFinite(rounded) ? rounded : undefined;
}

/** normalize overrides once: keep positive integer thresholds, sort ascending, merge duplicate thresholds */
function _normalizeOverrides(overrides: _WireTier[] | null | undefined): _NormalizedTier[] {
  if (!overrides?.length) return [];
  const byThreshold = new Map<number, _NormalizedTier>();
  for (const ov of overrides) {
    const threshold = _posInt(ov.min_prompt_tokens);
    if (threshold === undefined) continue;
    const merged = byThreshold.get(threshold) ?? { minPromptTokens: threshold };
    for (const field of ['prompt', 'completion', 'input_cache_read', 'input_cache_write'] as const) {
      const parsed = _perM(ov[field]);
      if (parsed !== undefined)
        merged[field] = parsed;
    }
    byThreshold.set(threshold, merged);
  }
  return Array.from(byThreshold.values()).sort((a, b) => a.minPromptTokens - b.minPromptTokens);
}

/** base price plus normalized long-context tiers -> flat when every tier agrees, else { upTo, price }[] */
function _tieredPrice(base: number | undefined, tiers: _NormalizedTier[], field: _PriceField): _Price | undefined {
  if (base === undefined) return undefined;
  if (!tiers.length) return base;
  const prices = [base];
  for (const tier of tiers)
    prices.push(tier[field] ?? prices[prices.length - 1]); // a tier silent on a field keeps the previous price
  if (prices.every(p => p === prices[0])) return base;
  return prices.map((price, i) => ({ upTo: i < tiers.length ? tiers[i].minPromptTokens : null, price }));
}

function _isPositive(price: _Price | undefined): boolean {
  return typeof price === 'number' ? price > 0 : Array.isArray(price) && price.some(t => typeof t.price === 'number' && t.price > 0);
}

function _chatPrice(input: _Price | undefined, output: _Price | undefined, cacheRead: _Price | undefined, cacheWrite: _Price | undefined): ModelDescriptionSchema['chatPrice'] {
  if (input === undefined || output === undefined) return undefined;
  const hasCache = cacheRead !== undefined && (_isPositive(cacheRead) || _isPositive(cacheWrite));
  return {
    input,
    output,
    ...(hasCache ? { cache: { read: cacheRead, ...(_isPositive(cacheWrite) ? { write: cacheWrite } : {}) } } : {}),
  };
}

/** a listed parameter counts unless explicitly disabled */
function _paramSupported(params: Record<string, unknown> | null | undefined, key: string): boolean {
  const value = params?.[key];
  return value !== undefined && value !== null && value !== false;
}

function _paramMaxTokens(params: Record<string, unknown> | null | undefined): number | undefined {
  const spec = params?.max_tokens;
  if (!spec || typeof spec !== 'object' || !('max' in spec)) return undefined;
  return _posInt((spec as { max?: unknown }).max);
}

function _formatPrecisionNote(quantization: string): string {
  const upper = quantization.toUpperCase();
  return upper === 'BF16' || upper === 'FP16' ? `Served in ${upper}.` : `Served ${upper}-quantized.`;
}


function _modelToDescription(model: WireGmiCloudModel): ModelDescriptionSchema {
  const interfaces: DModelInterfaceV1[] = [LLM_IF_OAI_Chat];
  let contextWindow: number | null = _posInt(model.context_length) ?? null;
  let maxCompletionTokens: number | undefined;
  let chatPrice: ModelDescriptionSchema['chatPrice'];

  const inputs = (model.input_modalities ?? []).map(m => typeof m === 'string' ? { type: m } : m);
  const outputs = (model.output_modalities ?? []).map(m => typeof m === 'string' ? { type: m } : m);
  const textIn = inputs.find(m => m.type === 'text');
  const textOut = outputs.find(m => m.type === 'text');

  // capabilities: only what the row declares (v2.4 rows, or string modality lists)
  if (inputs.some(m => m.type === 'image'))
    interfaces.push(LLM_IF_OAI_Vision);
  const params = textOut && 'supported_parameters' in textOut ? textOut.supported_parameters : undefined;
  if (_paramSupported(params, 'tools'))
    interfaces.push(LLM_IF_OAI_Fn);
  if (_paramSupported(params, 'reasoning'))
    interfaces.push(LLM_IF_OAI_Reasoning);
  if (textOut && 'streaming' in textOut && textOut.streaming === false)
    interfaces.push(LLM_IF_HOTFIX_NoStream);

  if (model.pricing) {
    // standard shape: flat per-token prices, long-context tiers in `overrides`
    const p = model.pricing;
    const tiers = _normalizeOverrides(p.overrides);
    chatPrice = _chatPrice(
      _tieredPrice(_perM(p.prompt), tiers, 'prompt'),
      _tieredPrice(_perM(p.completion), tiers, 'completion'),
      _tieredPrice(_perM(p.input_cache_read), tiers, 'input_cache_read'),
      _tieredPrice(_perM(p.input_cache_write), tiers, 'input_cache_write'),
    );
  } else {
    // v2.4 shape: per-modality price lists
    const price = (list: { type?: string | null, cost_usd?: string | number | null }[] | null | undefined, type: string) =>
      _perM(list?.find(p => p.type === type)?.cost_usd);
    const inPricing = textIn && 'pricing' in textIn ? textIn.pricing : undefined;
    const outPricing = textOut && 'pricing' in textOut ? textOut.pricing : undefined;
    chatPrice = _chatPrice(price(inPricing, 'prompt'), price(outPricing, 'completion'), price(inPricing, 'cached_prompt'), undefined);
  }
  if (chatPrice?.cache)
    interfaces.push(LLM_IF_OAI_PromptCaching);

  if (textIn && 'supported_inputs' in textIn)
    contextWindow = _posInt(textIn.supported_inputs?.max_context_length?.value) ?? contextWindow;

  // v2.4 rows can declare both an output max_length and a tighter max_tokens parameter ceiling; pick the smaller positive limit
  const maxLength = textOut && 'max_length' in textOut ? _posInt(textOut.max_length?.value) : undefined;
  const maxTokensParam = _paramMaxTokens(params);
  if (maxLength !== undefined && maxTokensParam !== undefined)
    maxCompletionTokens = Math.min(maxLength, maxTokensParam);
  else
    maxCompletionTokens = maxLength ?? maxTokensParam;

  // description: catalog text (absent on standard rows) + serving precision when not already stated
  const baseDescription = model.description?.trim() || '';
  const precisionNote = model.quantization && !_PRECISION_IN_DESC_RE.test(baseDescription)
    ? _formatPrecisionNote(model.quantization)
    : '';
  const description = [baseDescription, precisionNote].filter(Boolean).join(' ');

  const created = _nonNegInt(model.created);

  return {
    id: model.id,
    label: model.name || model.id,
    created,
    updated: created,
    description,
    contextWindow,
    interfaces,
    ...(maxCompletionTokens ? { maxCompletionTokens } : {}),
    ...(chatPrice ? { chatPrice } : {}),
  };
}


export function gmiCloudModelsToModelDescriptions(wireModels: unknown): ModelDescriptionSchema[] {
  const rawRows = wireGmiCloudListOutputSchema.parse(wireModels).data;

  // per-row parse: drop malformed rows individually, but fail if a non-empty catalog parses zero rows
  const parsedRows = rawRows.flatMap(row => wireGmiCloudModelSchema.safeParse(row).data ?? []);
  if (rawRows.length > 0 && parsedRows.length === 0)
    throw new Error('GMI Cloud: failed to parse any models from upstream listing');

  const seen = new Set<string>();
  return parsedRows

    // v2.4 rows: filter eligibility before deduplication so an unready/non-text duplicate cannot shadow a live row
    .filter(model => model.is_ready !== false)
    .filter(model => !model.output_modalities || model.output_modalities.some(m => (typeof m === 'string' ? m : m.type) === 'text'))

    // listed duplicates: first eligible row wins
    .filter(model => !seen.has(model.id) && !!seen.add(model.id))

    .map(_modelToDescription)

    // creator ascending, newest first within, then id
    .sort((a, b) => {
      const aCreator = a.id.split('/')[0];
      const bCreator = b.id.split('/')[0];
      return aCreator.localeCompare(bCreator) || (b.created || 0) - (a.created || 0) || a.id.localeCompare(b.id);
    });
}
