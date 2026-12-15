import * as React from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useShallow } from 'zustand/react/shallow';


/// Global AI Preferences ///

// defaults to {} which means that the resolved block policies will inherit the defaults for each block type
type _DAIBlockPoliciesOverrides = Partial<Record<DAIBlockTypeId, Partial<DAIBlockPolicy>>>;

export type DAIBlockTypeId = 'aix.thinking' | 'aix.tools' | 'aix.images'; // forward-compatible

interface DAIBlockPolicy {
  /** Whether this block type is rendered in chat messages. Falls back to per-type default when undefined. */
  show: boolean;
  /** How blocks of this type are included in chat history sent to the AI service. */
  send: DAIBlockPolicySend;
  /** How blocks of this type are persisted in chat storage. */
  store: DAIBlockPolicyStore;
}

/**
 * Recency policy strings. The "last" prefix counts trailing items in conversation order.
 * - send-last-blocks:N  - keep the last N fragments of this block type (across all messages)
 * - send-last-msgs:N    - keep this block type from the last N messages (by position, even if absent)
 * - send-last-msgs-with:N - keep this block type from the last N messages that CONTAIN it
 *
 * Note: `last-blocks:N` is inherently "with" (you can only count blocks that exist), so no `-with` variant.
 */
export type DAIBlockPolicySend =
  | 'all'
  | `send-last-blocks:${number}`
  | `send-last-msgs:${number}`
  | `send-last-msgs-with:${number}`
  | 'none';

export type DAIBlockPolicyStore =
  | 'all'
  | `store-last-blocks:${number}`
  | `store-last-msgs:${number}`
  | `store-last-msgs-with:${number}`
  | 'discard';


// single source of truth: per-block defaults + the visibility-mask bit baked in
const _BP_DEFAULTS: Record<DAIBlockTypeId, DAIBlockPolicy & { readonly _showBit: number }> = {
  // images are sent whole: a window (last N) changes the request before later reasoning each time it moves, and by the rule
  // below that reasoning is then dropped (inferred from it, not measured for images)
  'aix.images': { _showBit: 1 << 0, show: true, send: 'all', store: 'all' },
  // thinking is sent and stored whole: a vendor reuses reasoning only while everything before it goes back unchanged, and
  // OpenAI (GPT-6.2 and later) drops the newest trace too when an older one is missing (kb/modules/LLM-openai-responses.md)
  'aix.thinking': { _showBit: 1 << 1, show: true, send: 'all', store: 'all' },
  'aix.tools': { _showBit: 1 << 2, show: true, send: 'all', store: 'all' },
} as const;


export type AIVndAntInlineFilesPolicy = 'off' | 'inline-file' | 'inline-file-and-delete' | 'discard';

export type AIVndGeminiVertexLinksPolicy = 'as-is' | 'resolve';

/**
 * Which parallel Beam requests reuse the chat's OpenAI code sandbox (container) from the previous turn. OpenAI runs one
 * request per container at a time: 3+ parallel requests on one container stall for minutes (#1211).
 * - 'all': every request reuses it (default)
 * - 'first': only a request that finds it free reuses it; the others start in a fresh one
 * - 'none': every request starts in a fresh one
 */
export type AIVndOaiBeamSandboxPolicy = 'all' | 'first' | 'none';


interface AIPreferencesState {

  // AI Block-policy map
  blockPolicies: _DAIBlockPoliciesOverrides;

  // Vendors: Anthropic special policies
  vndAntInlineFiles: AIVndAntInlineFilesPolicy;

  // Vendors: Gemini/Vertex AI grounding redirect links
  vndGeminiVertexLinks: AIVndGeminiVertexLinksPolicy;

  // Vendors: OpenAI code sandbox reuse across parallel Beam requests
  vndOaiBeamSandbox: AIVndOaiBeamSandboxPolicy;

}

export interface AIPreferencesActions {

  // AI Block policies
  setBlockPolicy: (blockId: DAIBlockTypeId, partial: Partial<DAIBlockPolicy>) => void;

  // Vendors: Anthropic
  setVndAntInlineFiles: (policy: AIVndAntInlineFilesPolicy) => void;

  // Vendors: Gemini
  setVndGeminiVertexLinks: (policy: AIVndGeminiVertexLinksPolicy) => void;

  // Vendors: OpenAI
  setVndOaiBeamSandbox: (policy: AIVndOaiBeamSandboxPolicy) => void;

  // Maintenance
  resetToDefaults: () => void;

}


const createAIPreferencesDefaults = (): AIPreferencesState => ({
  blockPolicies: {},
  vndAntInlineFiles: 'inline-file',
  vndGeminiVertexLinks: 'as-is',
  vndOaiBeamSandbox: 'all',
});


export const useAIPreferencesStore = create<AIPreferencesState & AIPreferencesActions>()(persist((_set) => ({

  ...createAIPreferencesDefaults(),

  // Block policies
  setBlockPolicy: (blockId, partial) => _set(state => ({
    blockPolicies: { ...state.blockPolicies, [blockId]: { ...state.blockPolicies[blockId], ...partial } },
  })),

  // Vendors: Anthropic
  setVndAntInlineFiles: (vndAntInlineFiles: AIVndAntInlineFilesPolicy) => _set({ vndAntInlineFiles }),

  // Vendors: Gemini
  setVndGeminiVertexLinks: (vndGeminiVertexLinks: AIVndGeminiVertexLinksPolicy) => _set({ vndGeminiVertexLinks }),

  // Vendors: OpenAI
  setVndOaiBeamSandbox: (vndOaiBeamSandbox: AIVndOaiBeamSandboxPolicy) => _set({ vndOaiBeamSandbox }),

  // Maintenance
  resetToDefaults: () => _set(createAIPreferencesDefaults()),

}), {
  name: 'app-ai-preferences',
  version: 2,
  migrate: (state: any, fromVersion: number): AIPreferencesState => {
    // v2: drop any 'aix.tools' override so it re-inherits the new 'all' send/store defaults
    if (fromVersion < 2 && state?.blockPolicies)
      delete state.blockPolicies['aix.tools'];
    return state;
  },
}));


// Selectors / getters

/**
 * Resolves the content policy for all block types and of a single phase.
 * Returns a map of block type -> transformed policy for that block type.
 *
 * Used by 'send' (aix.client) and 'store' (XE history/branching (post-chat, post-beam) -> store-chats)
 */
export function getMappedAIContentPolicies<R>(
  phase: 'send' | 'store',
  mappingFn: (blockId: DAIBlockTypeId, policyValue: DAIBlockPolicySend | DAIBlockPolicyStore) => R,
): Map<DAIBlockTypeId, R> {

  const { blockPolicies } = useAIPreferencesStore.getState();

  const result = new Map<DAIBlockTypeId, R>();
  for (const key in _BP_DEFAULTS) {
    const blockId = key as DAIBlockTypeId;
    const policyValue = blockPolicies[blockId]?.[phase] ?? _BP_DEFAULTS[blockId][phase];
    result.set(blockId, mappingFn(blockId, policyValue));
  }
  return result;
}

/**
 * Resolves the full Policy (show/send/store) for a given block type.
 * Overlays the defaults with any user overrides.
 *
 * Stable because it's a shallow object with bool/strings.
 *
 * Used by the UI to display the current values.
 */
export function useAIContentPolicy(blockId: DAIBlockTypeId): DAIBlockPolicy {
  return useAIPreferencesStore(useShallow(({ blockPolicies: policies }) => {
    // strip the private _showBit field
    const { _showBit: _, ...defaults } = _BP_DEFAULTS[blockId];
    return {
      ...defaults,
      ...policies[blockId],
    };
  }));
}

/**
 * Hook returning a stable predicate that decides whether an item is visible,
 * given a mapper from item to block type (`null` means "not a block-policy fragment - always visible").
 */
export function useAIContentVisibilityPredicate<T>(getBlockTypeStable: (item: T) => DAIBlockTypeId | null): (item: T) => boolean {

  // external state: the bitmask (for stability, changes rarely, for the next memo)
  const mask = useAIPreferencesStore(_visibilityMaskSelector_stable);

  // returns a function that takes any item (e.g. a fragment), maps it to a block type, and returns its visibility based on the cached mask
  return React.useMemo(() => {
    if (mask === null) return () => true; // all visible
    return (item: T) => {
      const blockType = getBlockTypeStable(item);
      return blockType === null ? true : (mask & _BP_DEFAULTS[blockType]._showBit) !== 0;
    };
  }, [mask, getBlockTypeStable]);
}

function _visibilityMaskSelector_stable({ blockPolicies: bp }: AIPreferencesState): number | null {
  let anyHidden = false;
  let visibleMask = 0;
  for (const blockId in _BP_DEFAULTS) {
    const _meta = _BP_DEFAULTS[blockId as DAIBlockTypeId];
    if (bp[blockId as DAIBlockTypeId]?.show ?? _meta.show) visibleMask |= _meta._showBit;
    else anyHidden = true;
  }
  return anyHidden ? visibleMask : null;
}


export function getVndAntInlineFiles(): AIVndAntInlineFilesPolicy {
  return useAIPreferencesStore.getState().vndAntInlineFiles;
}

export function getVndOaiBeamSandbox(): AIVndOaiBeamSandboxPolicy {
  return useAIPreferencesStore.getState().vndOaiBeamSandbox;
}

export function getVndGeminiVertexLinks(): AIVndGeminiVertexLinksPolicy {
  return useAIPreferencesStore.getState().vndGeminiVertexLinks;
}


export function useAIContentPoliciesAreDefault(): boolean {
  return useAIPreferencesStore(useShallow(state => {
    if (state.vndAntInlineFiles !== 'inline-file' || state.vndGeminiVertexLinks !== 'as-is' || state.vndOaiBeamSandbox !== 'all')
      return false;
    return Object.keys(state.blockPolicies).length <= 0;
  }));
}

export function resetAIPreferencesToDefaults(): void {
  useAIPreferencesStore.getState().resetToDefaults();
}
