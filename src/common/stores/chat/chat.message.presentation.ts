import { shallowEquals } from '~/common/util/hooks/useShallowObject';

import type { DMessage, DMessagePresentation } from './chat.message';


/**
 * Delta for editMessage's updater, applied to the latest message. No-op writes are declined.
 * Undefined removes one override; null resets the whole presentation.
 * Write it without touching timestamps. On a finished message, as a final write: the change must persist/sync. On a
 * generating message, as a non-final one: it must not complete the generation, whose updates write other fields and
 * whose last write saves it.
 */
export function messagePatchPresentation(message: Pick<DMessage, 'presentation'>, update: Partial<DMessagePresentation> | null): Pick<DMessage, 'presentation'> | false {
  const previous = message.presentation;
  if (update === null)
    return previous === undefined ? false : { presentation: undefined };

  // Preserve unknown fields, and normalize undefined values to absence.
  const merged: DMessagePresentation = Object.fromEntries(
    Object.entries({ ...previous, ...update }).filter(([, value]) => value !== undefined),
  );
  const presentation = Object.keys(merged).length ? merged : undefined;
  if (shallowEquals(previous, presentation)) return false;
  return { presentation };
}

/**
 * Resolve only at the owning consumer. Body text defaults must not become overrides for attachment/other renderers.
 * Unknown future values inherit defaults when read; they remain intact in storage.
 */
export function resolveMessagePresentation(presentation: DMessagePresentation | undefined, defaults: Required<DMessagePresentation>): Required<DMessagePresentation> {
  return {
    textMode: presentation?.textMode === 'plain' || presentation?.textMode === 'markdown' ? presentation.textMode : defaults.textMode,
    fragmentGrouping: presentation?.fragmentGrouping === 'grouped' || presentation?.fragmentGrouping === 'ungrouped' ? presentation.fragmentGrouping : defaults.fragmentGrouping,
  };
}
