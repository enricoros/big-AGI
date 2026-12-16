import { AixIssueThrow } from '~/modules/aix/client/aix.client.errors';
import { aixChatGenerateText_Simple } from '~/modules/aix/client/aix.client';
import { aixIssuePolicy } from '~/modules/aix/shared/aix.issues.policy';

import type { DLLMId } from '~/common/stores/llms/llms.types';
import type { DMessage } from '~/common/stores/chat/chat.message';
import type { Immutable } from '~/common/types/immutable.types';


// models whose service refused until the user acts (key, credit, region): not asked again in this session
const _refusedLlmIds = new Set<DLLMId>();


/**
 * aixChatGenerateText_Simple for the small jobs around a chat (titles): on the utility model, or on the model of the
 * chat's last reply once the utility one is refused.
 */
export async function aifnUtilityText(history: Immutable<DMessage[]>, ...args: Parameters<typeof aixChatGenerateText_Simple>): Promise<string> {
  const [utilityLlmId, ...rest] = args;
  const chatLlmId = history.map(m => m.generator?.mgt === 'aix' ? m.generator.aix?.mId : undefined).findLast(id => !!id);

  const llmId = [utilityLlmId, chatLlmId].find(id => id && !_refusedLlmIds.has(id));
  if (!llmId) throw new Error('No model left for this: refused by their services');

  try {
    return await aixChatGenerateText_Simple(llmId, ...rest);
  } catch (error: any) {
    const isRefusal = error instanceof AixIssueThrow && error.issue.code === 'dispatch-http'
      && (aixIssuePolicy(error.issue).recovery === 'user' || error.issue.causeCode === '1113' /* Z.ai: no balance, as a 429 */);
    if (!isRefusal) throw error;
    _refusedLlmIds.add(llmId);
    return aifnUtilityText(history, ...args);
  }
}
