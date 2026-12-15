import type { DAIBlockPolicySend, DAIBlockPolicyStore, DAIBlockTypeId } from '~/common/stores/store-ai';
import type { Immutable } from '~/common/types/immutable.types';
import { getMappedAIContentPolicies } from '~/common/stores/store-ai';

import type { DMessage, DMessageId } from '../chat.message';
import { DMessageFragment, fragmentDropReasoningContinuity, isContentFragment, isContentOrAttachmentFragment, isImagePart, isToolInvocationPart, isToolResponsePart, isVoidThinkingFragment } from '../chat.fragments';


export type DBlockPolicyPhase = 'send' | 'store';

/**
 * SCOPE:
 * - 'send' phase: applies to ALL messages (user + assistant). The user opted into a request-shaping budget;
 *   honoring it on both sides keeps the budget meaningful. The chat itself is untouched.
 * - 'store' phase: applies to ASSISTANT content only. User-attached fragments are user data;
 *   silently deleting them from history would be data loss.
 * - `aiContentPolicyExclude` caller-supplied set of message IDs whose content must be passed through and excluded from recency-budget counting.
 * - System instructions: never policy-managed (authored content).
 */

type DecisionMap = Map<DAIBlockTypeId, BlockDecision>;

/** Per-block-type filter decision derived from the policy + the (assistant) message list */
type BlockDecision =
  | { kind: 'all' }                                       // keep every fragment of this type
  | { kind: 'none' }                                      // drop every fragment of this type
  | { kind: 'block-budget'; remaining: number }           // keep up to N fragments (decremented during reverse iteration)
  | { kind: 'msg-cutoff'; cutoffMsgIdx: number }          // keep iff message index >= cutoff
  | { kind: 'msg-set'; allowedMsgIdxs: Set<number> };     // keep iff message index is in the set


export function getAIContentBlockTypeForFragment(fragment: Immutable<DMessageFragment>): DAIBlockTypeId | null {
  if (isContentOrAttachmentFragment(fragment) && isImagePart(fragment.part))
    return 'aix.images';

  if (isVoidThinkingFragment(fragment))
    return 'aix.thinking';

  if (isContentFragment(fragment) && (isToolInvocationPart(fragment.part) || isToolResponsePart(fragment.part)))
    return 'aix.tools';

  return null;
}


/**
 * Single-pass fragment strip: drop fragments whose block type is in `dropBlockTypes`, then optionally
 * clear vendor reasoning-continuity sidecars on the survivors. Used at context boundaries (Beam gather,
 * re-beam transfer-back, multi-fusion accept) where the originating model's reasoning context is no
 * longer coherent.
 */
export function applyAIBlockStripToFragments(
  fragments: Immutable<DMessageFragment[]>,
  options: {
    dropBlockTypes?: readonly DAIBlockTypeId[];
    dropReasoningContinuity?: boolean;
  },
): DMessageFragment[] {
  const { dropBlockTypes, dropReasoningContinuity } = options;
  const result: DMessageFragment[] = [];
  for (const f of fragments) {
    if (dropBlockTypes?.length) {
      const blockType = getAIContentBlockTypeForFragment(f);
      if (blockType && dropBlockTypes.includes(blockType)) continue;
    }
    result.push(dropReasoningContinuity ? fragmentDropReasoningContinuity(f) : f);
  }
  return result;
}

/**
 * Applies persisted block policies to a message list.
 *
 * - send:  filters the float history assembled for an AI request (all messages participate).
 * - store: prunes persisted conversation history after a response lands (assistant messages only).
 *
 * Used by 'send' (aix.client) and 'store' (XE history/branching (post-chat, post-beam) -> store-chats)
 */
export function applyAIBlockPoliciesToMessages(
  messages: Immutable<DMessage[]>,
  phase: DBlockPolicyPhase,
  options?: {
    dropEmptyMessages?: boolean;
    excludeMessageIds?: ReadonlySet<DMessageId>; // do not apply policies and and not count these against the budgets
  },
): Immutable<DMessage[]> {
  if (!messages.length) return messages;

  const assistantOnly = phase === 'store';
  const excludedIds = options?.excludeMessageIds;
  const decisions = getMappedAIContentPolicies(phase, (blockId, policyValue) =>
    _decisionForBlockId(blockId, policyValue, messages, assistantOnly, excludedIds));

  // messages with potentially dropped fragments, built in reverse for easier cutoff logic
  const nextMessagesReversed: Immutable<DMessage>[] = [];
  let anyMessageModified = false;

  // iterate reverse so the block-budget counter consumes newest fragments first
  for (let mIndex = messages.length - 1; mIndex >= 0; mIndex--) {
    const message = messages[mIndex];

    // role-scoped for 'store' only: protect user/system content from auto-deletion
    if (assistantOnly && message.role !== 'assistant') {
      nextMessagesReversed.push(message);
      continue;
    }

    // caller-flagged exemption (e.g. Beam Merge `aN` alternatives): pass through, do not filter
    if (excludedIds?.has(message.id)) {
      nextMessagesReversed.push(message);
      continue;
    }

    const applied = _applyDecisionsToFragments(message.fragments, mIndex, decisions);
    if (applied.modified) {
      anyMessageModified = true;
      if (applied.fragments.length || !options?.dropEmptyMessages)
        nextMessagesReversed.push({ ...message, fragments: applied.fragments });
    } else
      nextMessagesReversed.push(message);
  }

  return anyMessageModified ? nextMessagesReversed.reverse() : messages;
}


// --- internals ---

function _decisionForBlockId(
  blockId: DAIBlockTypeId,
  policyValue: DAIBlockPolicySend | DAIBlockPolicyStore,
  messages: ReadonlyArray<Pick<Immutable<DMessage>, 'id' | 'fragments' | 'role'>>,
  assistantOnly: boolean,
  excludedIds: undefined | ReadonlySet<DMessageId>,
): BlockDecision {

  if (policyValue === 'all') return { kind: 'all' };
  if (policyValue === 'none' || policyValue === 'discard') return { kind: 'none' };

  // parse policy value; accepts: (send|store)-last-(blocks|msgs|msgs-with):N
  const match = /^(?:send|store)-last-(blocks|msgs|msgs-with):(\d+)$/.exec(policyValue);
  if (!match) return { kind: 'all' }; // unknown shape - fail open

  const policyMode = match[1] as 'blocks' | 'msgs' | 'msgs-with';
  const policyN = parseInt(match[2], 10);
  if (policyN <= 0) return { kind: 'none' }; // 0 == drop everything

  switch (policyMode) {
    case 'blocks':
      return { kind: 'block-budget', remaining: policyN };

    case 'msgs':
      // index of the Nth-from-last qualifying message (assistant-only for store; any for send)
      let seen = 0;
      let cutoffMsgIdx = messages.length; // default: nothing qualifies
      for (let i = messages.length - 1; i >= 0; i--) {

        // excluded messages do not count against the policy budget
        if (assistantOnly && messages[i].role !== 'assistant') continue;
        if (excludedIds?.has(messages[i].id)) continue;

        seen++;
        if (seen === policyN) {
          cutoffMsgIdx = i;
          break;
        }
      }
      return { kind: 'msg-cutoff', cutoffMsgIdx };

    case 'msgs-with':
      // last N qualifying messages that contain this block
      const allowed = new Set<number>();
      let kept = 0;
      for (let i = messages.length - 1; i >= 0 && kept < policyN; i--) {

        // excluded messages do not count against the policy budget
        if (assistantOnly && messages[i].role !== 'assistant') continue;
        if (excludedIds?.has(messages[i].id)) continue;

        const hasBlock = messages[i].fragments.some(f => getAIContentBlockTypeForFragment(f) === blockId);
        if (hasBlock) {
          allowed.add(i);
          kept++;
        }
      }
      return { kind: 'msg-set', allowedMsgIdxs: allowed };
  }
}

function _applyDecisionsToFragments(
  fragments: Immutable<DMessageFragment[]>,
  msgIdx: number,
  decisions: DecisionMap,
): { fragments: Immutable<DMessageFragment[]>; modified: boolean } {

  if (!fragments.length)
    return { fragments, modified: false };

  const keptReversed: Immutable<DMessageFragment>[] = [];
  let modified = false;

  for (let fIndex = fragments.length - 1; fIndex >= 0; fIndex--) {
    const fragment = fragments[fIndex];
    const blockId = getAIContentBlockTypeForFragment(fragment);
    const keep = !blockId || __shouldKeepFragment(blockId, msgIdx, decisions);

    if (keep) keptReversed.push(fragment);
    else modified = true;
  }

  return modified
    ? { modified: true, fragments: keptReversed.reverse() }
    : { modified: false, fragments };
}

function __shouldKeepFragment(blockId: DAIBlockTypeId, msgIdx: number, decisions: DecisionMap): boolean {
  const d = decisions.get(blockId);
  if (!d) return true;
  switch (d.kind) {
    case 'all':
      return true;
    case 'none':
      return false;
    case 'block-budget':
      if (d.remaining <= 0) return false;
      d.remaining--;
      return true;
    case 'msg-cutoff':
      return msgIdx >= d.cutoffMsgIdx;
    case 'msg-set':
      return d.allowedMsgIdxs.has(msgIdx);
  }
}
