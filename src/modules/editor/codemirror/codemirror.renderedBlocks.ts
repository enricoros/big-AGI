/**
 * Rendered blocks: DOM nodes inside the view that React draws Markdown into, with the chat's block renderer. A feature
 * asks for one when CodeMirror creates a widget's DOM and gives it back when CodeMirror destroys it; the view draws
 * every block in the list through a portal. In a view without the facet, features leave blocks as source.
 */
import { Facet } from '@codemirror/state';


export interface RenderedBlocks {
  mount: (dom: HTMLElement, source: string) => void;
  unmount: (dom: HTMLElement) => void;
}

export const renderedBlocks = Facet.define<RenderedBlocks, RenderedBlocks | null>({
  combine: values => values[0] ?? null,
});


interface MountedBlock {
  dom: HTMLElement;
  source: string;
  key: string; // one per mount: a new DOM node never reuses another block's React state
}

/** The mounted blocks, as an external store for React. */
export function createRenderedBlocks() {
  const blocks = new Map<HTMLElement, MountedBlock>();
  const listeners = new Set<() => void>();
  let snapshot: MountedBlock[] = [];
  let mounts = 0;

  const changed = () => {
    snapshot = Array.from(blocks.values());
    listeners.forEach(listener => listener());
  };

  return {
    mount: (dom: HTMLElement, source: string) => {
      blocks.set(dom, { dom, source, key: 'block-' + ++mounts });
      changed();
    },
    unmount: (dom: HTMLElement) => {
      if (blocks.delete(dom)) changed();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
  };
}
