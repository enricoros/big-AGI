import { aixIssueFails } from '~/modules/aix/shared/aix.issues';

import { DMessageFragment, isAixIssuePart, isContentFragment, isErrorPart } from './chat.fragments';
import type { DMessage, DMessageGenerator } from './chat.message';


/**
 * Terminal outcome of a generated message - the one classification every surface and predicate derives from.
 * The LL outcome (AixChatGenerateTerminal_LL) is this same type: the reassembler derives it from the final message.
 * - 'completed': success - the only one
 * - 'truncated': out of tokens - an error typed apart from 'failed', so it renders as warning rather than danger
 * - 'failed':    error - stop reason 'issue' or 'filter'; without a known stop reason, a trailing issue that failed the generation, or error fragment
 * - 'aborted':   stopped by the user - neither success nor error
 */
export type DMessageTerminalOutcome = 'completed' | 'truncated' | 'failed' | 'aborted';

/** The terminal outcome, or 'pending' while the message is still generating. */
export type DMessageOutcome = DMessageTerminalOutcome | 'pending';

/** What the outcome is derived from: a DMessage, or an accumulator with readonly fragments (the reassembler) */
type MessageOutcomeSource = Pick<DMessage, 'generator' | 'pendingIncomplete'> & { fragments: readonly DMessageFragment[] };


// configuration

/**
 * Policy per outcome, read by automation instead of re-decided per site (through messageOutcomePolicy):
 * - rerun:  an automatic re-run makes sense (Beam 'Start all', auto-retry, future chaining); a manual Retry is always available
 * - cost:   what a re-run buys: 'none' (nothing to run), 'repeat' (same cap, same cut, same bill), 'new' (a fresh attempt can end differently)
 * - usable: the output stands as a complete answer (Use, continue to chat); which endings a Beam merge leaves out is a setting (modules/beam: beam.filter.ts)
 */
const _outcomePolicy = {
  completed: { rerun: false, cost: 'none', usable: true },
  truncated: { rerun: false, cost: 'repeat', usable: false },
  failed: { rerun: true, cost: 'new', usable: false },
  aborted: { rerun: true, cost: 'new', usable: false },
  pending: { rerun: false, cost: 'none', usable: false },
} as const satisfies Record<DMessageOutcome, { rerun: boolean; cost: 'none' | 'repeat' | 'new'; usable: boolean }>;


// derivation

/** Stored stop reason -> outcome. A table, not a switch: Next 15.5's SWC minifier drops the code after a `case undefined: break` switch (swc#11970). */
const _outcomeByStopReason = {
  'out-of-tokens': 'truncated',
  'issue': 'failed',
  'filter': 'failed',
  'client-abort': 'aborted',
} as const satisfies Record<NonNullable<DMessageGenerator['tokenStopReason']>, DMessageTerminalOutcome>;

export function messageOutcome(message: MessageOutcomeSource): DMessageOutcome {
  return message.pendingIncomplete ? 'pending' : messageTerminalOutcome(message);
}

export function messageTerminalOutcome(message: Omit<MessageOutcomeSource, 'pendingIncomplete'>): DMessageTerminalOutcome {
  const stopReason = message.generator?.tokenStopReason;
  if (stopReason !== undefined && Object.hasOwn(_outcomeByStopReason, stopReason))
    return _outcomeByStopReason[stopReason];
  // no stop reason (pre-stop-reason messages, clean ends without a finish reason), or one this build does not know (a newer build or peer):
  // the last content fragment decides - evidence, not absence; issues that did not fail and trailing void notices do not weigh in.
  // Content after a failing issue reads completed, as after an error part: a message joined from several generations
  // (Beam 'Use all', a call transcript) has no stop reason, while one generation an issue failed stores stop reason 'issue'
  for (let i = message.fragments.length - 1; i >= 0; i--) {
    const fragment = message.fragments[i];
    if (!isContentFragment(fragment)) continue;
    if (isAixIssuePart(fragment.part)) {
      if (aixIssueFails(fragment.part.issue)) return 'failed';
      continue;
    }
    return isErrorPart(fragment.part) ? 'failed' : 'completed';
  }
  return 'completed';
}


// presentation

/** Outcome -> Joy palette key. Truncation is an error typed apart: warning, not danger. A user stop is neutral on Beam cards (#1070); chat bubbles tint truncation only. Beam cards, chat backgrounds, notices and tables color from this. */
const _outcomeColor = {
  completed: undefined,
  truncated: 'warning',
  failed: 'danger',
  aborted: 'neutral',
  pending: undefined,
} as const satisfies Record<DMessageOutcome, 'danger' | 'warning' | 'neutral' | undefined>;

/** Outcome -> user-facing label. One wording per outcome; null when there is nothing to say. */
const _outcomeLabel = {
  completed: null,
  truncated: 'Out of tokens',
  failed: 'Error',
  aborted: 'Stopped',
  pending: null,
} as const satisfies Record<DMessageOutcome, string | null>;


// access - the only way to read the tables above

export function messageOutcomePolicy(outcome: DMessageOutcome): (typeof _outcomePolicy)[DMessageOutcome] {
  return _outcomePolicy[_knownOutcome(outcome)];
}

export function messageOutcomeColor(outcome: DMessageOutcome): (typeof _outcomeColor)[DMessageOutcome] {
  return _outcomeColor[_knownOutcome(outcome)];
}

export function messageOutcomeLabel(outcome: DMessageOutcome): (typeof _outcomeLabel)[DMessageOutcome] {
  return _outcomeLabel[_knownOutcome(outcome)];
}

let _unknownOutcomeWarned = false;

/** An outcome outside the union (a miscompile or a bug) reads as 'pending' - no color, no label, no automation - never as a failure. */
function _knownOutcome(outcome: DMessageOutcome): DMessageOutcome {
  if (typeof outcome === 'string' && Object.hasOwn(_outcomePolicy, outcome))
    return outcome;
  if (!_unknownOutcomeWarned) {
    _unknownOutcomeWarned = true;
    console.warn('[DEV] message outcome outside the union, read as pending:', outcome);
  }
  return 'pending';
}
