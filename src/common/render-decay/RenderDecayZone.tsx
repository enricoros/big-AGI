import * as React from 'react';

import { streamingUpdatePacer } from '~/common/util/updatePacer';
import { useLabsAdaptiveRendering } from '~/common/stores/store-ux-labs';


/**
 * Render decay: a zone (a chat pane, the Beam rays grid, the merges grid) watches what its in-flux (streaming) blocks
 * cost to parse. When a parse gets too costly the zone decays, and those blocks render lighter (RenderMarkdownLite
 * instead of react-markdown) for as long as any of them streams. When the last one stops, the zone forgets: a heavy
 * message does not lighten the next one, and many merges decay and recover together.
 *
 * Too costly is said of a parse, not of the parsing per second: the pacer of streaming updates (updatePacer) decides
 * how often a block is updated, and a higher pace must not turn the same reply lite sooner. Two cases:
 *  - a parse costs 22 ms: a block that updates 15 times a second is then worth a third of the thread on its own. The
 *    value is a constant: it does not follow the pacer's pace
 *  - the pacer is behind: its streams get less than about 4 updates per second each, by what the updates cost. A
 *    smaller parse is then enough, as long as it is a third of what a turn costs: under that a lighter render would
 *    not help (in Safari a turn includes the layout and paint of the update, which on a large page outweigh the
 *    parse). That signal is the page's, not the zone's: a zone whose streams are lighter than the page's decays on it too
 *
 * With the setting 'off' the zone provides nothing and every block takes its usual path. 'debug' measures like 'auto',
 * highlights the lite blocks and logs the zone's life to the console.
 */

// configuration
const RENDER_DECAY_ENABLED = true; // kill switch
const DECAY_PARSE_MS = 1000 / 15 / 3; // decays once the parses of the zone average this: 22 ms, whatever the pacer's pace
const DECAY_BEHIND_PARSE_MS = 4; // ...or this, while the pacer is behind
const DECAY_BEHIND_PARSE_SHARE = 1 / 3; // ...and this share of what a turn of the pacer costs: under it a lighter render barely shortens the turns
const DECAY_PARSE_AVERAGE = 1 / 10; // the weight of one parse in that average: a single slow parse is not it

let _debugZoneCounter = 0;


interface RenderDecayZoneState {
  readonly measuring: boolean;
  readonly debug: boolean;
  readonly isDecayed: () => boolean;
  readonly subscribe: (onChange: () => void) => () => void;
  readonly enter: () => () => void; // a live stream registers; the returned function leaves
  readonly report: (parseMs: number) => void;
}

function _createRenderDecayZone(alwaysDecayed: boolean, debug: boolean): RenderDecayZoneState {
  let decayed = alwaysDecayed;
  let streams = 0;
  let parseAvgMs = 0; // of the recent parses of the zone's in-flux blocks
  const listeners = new Set<() => void>();

  const debugId = debug ? `zone#${++_debugZoneCounter}` : '';
  if (debug) console.log(`[DEV] RenderDecay ${debugId}: created`);

  const setDecayed = (value: boolean) => {
    if (alwaysDecayed || value === decayed) return;
    decayed = value;
    if (debug) console.log(`[DEV] RenderDecay ${debugId}: decay ${value ? 'ON' : 'OFF'}, parses average ${parseAvgMs.toFixed(1)} ms${value && parseAvgMs < DECAY_PARSE_MS ? ' (the pacer is behind)' : ''}, ${streams} streams, ${listeners.size} subscribers`);
    listeners.forEach(listener => listener());
  };

  return {
    measuring: !alwaysDecayed,
    debug,
    // both methods are for useSyncExternalStore
    isDecayed: () => decayed, // getSnapshot
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    // for instance counting at mount/unmount
    enter: () => {
      streams++;
      if (debug) console.log(`[DEV] RenderDecay ${debugId}: stream enter -> ${streams}`);
      return () => {
        --streams;
        if (debug) console.log(`[DEV] RenderDecay ${debugId}: stream leave -> ${streams}`);
        if (streams > 0) return;
        // the last live stream left: the zone forgets
        parseAvgMs = 0;
        setDecayed(false);
      };
    },
    // auto-activation of decay
    report: (parseMs) => {
      if (decayed) return;
      parseAvgMs += (parseMs - parseAvgMs) * DECAY_PARSE_AVERAGE;
      if (parseAvgMs >= DECAY_PARSE_MS)
        return setDecayed(true);
      if (parseAvgMs < DECAY_BEHIND_PARSE_MS) return;
      const behindTurnMs = streamingUpdatePacer.behindTurnMs();
      if (behindTurnMs && parseAvgMs >= behindTurnMs * DECAY_BEHIND_PARSE_SHARE)
        setDecayed(true);
    },
  };
}

const RenderDecayContext = React.createContext<RenderDecayZoneState | null>(null);


export function RenderDecayZone(props: { children: React.ReactNode }) {

  // external state
  const mode = useLabsAdaptiveRendering();

  // one zone per mode: decay flips reach only the subscribed in-flux blocks, and never re-render this subtree
  const zoneState = React.useMemo(() => {
    if (!RENDER_DECAY_ENABLED || mode === 'off') return null;
    return _createRenderDecayZone(mode === 'on', mode === 'debug');
  }, [mode]);

  return (
    <RenderDecayContext.Provider value={zoneState}>
      {props.children}
    </RenderDecayContext.Provider>
  );
}


const _noSubscribe = () => () => undefined;
const _notDecayed = () => false;

/**
 * Used by AutoBlocksRenderer - report costs, activate light rendering.
 *
 * For the owner of a block that may be in flux: while `inFlux`, registers a live stream with the enclosing zone and
 * returns whether decay is active - render lighter, 'debug' to also highlight it - and where to report parse costs
 * (undefined when not measuring).
 */
export function useRenderDecay(inFlux: boolean): { active: boolean | 'debug', onParseCost?: (parseMs: number) => void } {
  const zoneState = React.useContext(RenderDecayContext);
  const live = inFlux ? zoneState : null;

  const decayed = React.useSyncExternalStore(live?.subscribe ?? _noSubscribe, live?.isDecayed ?? _notDecayed, _notDecayed);

  // [effect] accounting of clients; once they all leave (unmount) the zone resets
  React.useEffect(() => live?.enter(), [live]);

  return {
    active: (decayed && live?.debug) ? 'debug' : decayed,
    onParseCost: (live?.measuring && !decayed) ? live.report : undefined,
  };
}
