import { create } from 'zustand';
import { persist } from 'zustand/middleware';



// UX Labs Experiments

// UxLabsSettings.tsx contains the graduated settings, but the following are not stated:
//  - Text Tools: dynamically shown where applicable
//  - Chat Mode: Follow-Ups; moved to Chat Advanced UI
interface UXLabsStore {

  labsAdaptiveRendering: 'auto' | 'on' | 'off' | 'debug'; // lighter rendering of streaming blocks: when heavy, always, never, as auto + highlight + log
  setLabsAdaptiveRendering: (labsAdaptiveRendering: 'auto' | 'on' | 'off' | 'debug') => void;

  labsDrawEveryToken: boolean; // Unlock Refresh: no decimation of streaming updates - read and switched through aix.client.throttle.ts. Third key of this flag (ex 'labsHighPerformance', 'labsUnlockRefresh'): renamed to reset it, not migrated
  setLabsDrawEveryToken: (labsDrawEveryToken: boolean) => void;

  labsAutoHideComposer: boolean;
  setLabsAutoHideComposer: (labsAutoHideComposer: boolean) => void;

  labsScreenWakeLock: boolean; // mobile: keep the screen on while generations run - default on, no UI yet
  setLabsScreenWakeLock: (labsScreenWakeLock: boolean) => void;

  labsShowShortcutBar: boolean;
  setLabsShowShortcutBar: (labsShowShortcutBar: boolean) => void;

  labsComposerAttachmentsInline: boolean;
  setLabsComposerAttachmentsInline: (labsComposerAttachmentsInline: boolean) => void;

  labsLosslessImages: boolean;
  setLabsPreserveLosslessImages: (labsLosslessImages: boolean) => void;

  labsSingleDollarLatex: boolean;
  setLabsSingleDollarLatex: (labsSingleDollarLatex: boolean) => void;

  labsUserMarkdown: boolean; // user messages render as markdown (user text flavor), not plain text
  setLabsUserMarkdown: (labsUserMarkdown: boolean) => void;

  labsUngroupedFragments: boolean; // messages render every fragment on its own, in stored order (render tree `ungrouped`)
  setLabsUngroupedFragments: (labsUngroupedFragments: boolean) => void;

}

export const useUXLabsStore = create<UXLabsStore>()(
  persist(
    (set) => ({

      labsAdaptiveRendering: 'auto', // lighter rendering of the block being written, once streaming gets heavy
      setLabsAdaptiveRendering: (labsAdaptiveRendering: 'auto' | 'on' | 'off' | 'debug') => set({ labsAdaptiveRendering }),

      labsDrawEveryToken: false,
      setLabsDrawEveryToken: (labsDrawEveryToken: boolean) => set({ labsDrawEveryToken }),

      labsAutoHideComposer: false,
      setLabsAutoHideComposer: (labsAutoHideComposer: boolean) => set({ labsAutoHideComposer }),

      labsScreenWakeLock: true,
      setLabsScreenWakeLock: (labsScreenWakeLock: boolean) => set({ labsScreenWakeLock }),

      labsShowShortcutBar: true,
      setLabsShowShortcutBar: (labsShowShortcutBar: boolean) => set({ labsShowShortcutBar }),

      labsComposerAttachmentsInline: false,
      setLabsComposerAttachmentsInline: (labsComposerAttachmentsInline: boolean) => set({ labsComposerAttachmentsInline }),

      labsLosslessImages: false,
      setLabsPreserveLosslessImages: (labsLosslessImages: boolean) => set({ labsLosslessImages }),

      labsSingleDollarLatex: false,
      setLabsSingleDollarLatex: (labsSingleDollarLatex: boolean) => set({ labsSingleDollarLatex }),

      labsUserMarkdown: false,
      setLabsUserMarkdown: (labsUserMarkdown: boolean) => set({ labsUserMarkdown }),

      labsUngroupedFragments: false,
      setLabsUngroupedFragments: (labsUngroupedFragments: boolean) => set({ labsUngroupedFragments }),

    }),
    {
      name: 'app-ux-labs',

      // Migrations:
      // - 1: turn on the screen capture by default (subsequently removed)
      // - 2: turn on adaptive rendering by default ('off' was the Labs default, so it moves to 'auto' once)
      version: 2,
      migrate: (state: any, fromVersion: number): UXLabsStore => {
        // passthrough re-stamps older blobs, keeps unknown fields
        if (fromVersion < 2 && state?.labsAdaptiveRendering === 'off')
          return { ...state, labsAdaptiveRendering: 'auto' };
        return state;
      },

    },
  ),
);

export function getLabsLosslessImages() {
  return useUXLabsStore.getState().labsLosslessImages;
}

export function getLabsScreenWakeLock() {
  return useUXLabsStore.getState().labsScreenWakeLock;
}

export function useLabsAdaptiveRendering() {
  return useUXLabsStore((s) => s.labsAdaptiveRendering);
}
