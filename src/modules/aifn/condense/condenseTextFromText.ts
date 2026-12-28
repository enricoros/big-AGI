import { aixChatGenerateText_Simple } from '~/modules/aix/client/aix.client';

import { getDomainModelIdOrThrow } from '~/common/stores/llms/store-llms';

import { CONDENSE_MAX_INPUT_CHARS, truncateToFullWords } from './condense.helpers';


const condenseSystemPrompt =
  `You are a text condenser. Rewrite the INPUT using as few tokens as possible while preserving its full meaning, intent, requests, constraints, names, numbers, code and links.
Remove filler, repetition and pleasantries. Keep the original language and the voice of the writer (first person stays first person).
Output the condensed text only: no preamble, no quotes, no explanations.`;


/**
 * Condenses the text the user is typing into the composer. Throws if no fast model is available.
 * Returns the original text if the model returned nothing or something longer than the input.
 */
export async function condenseTextFromTextOrThrow(draftText: string, contextRef: string): Promise<string> {

  const llmId = getDomainModelIdOrThrow(['fastUtil'], false, false, 'condense-text-from-text');

  const input = truncateToFullWords(draftText.trim(), CONDENSE_MAX_INPUT_CHARS);

  const condensed = (await aixChatGenerateText_Simple(
    llmId,
    condenseSystemPrompt,
    'Condense the INPUT below.\n\nINPUT:\n' + input,
    'composer-condense-text', contextRef,
    { llmResponseHint: 'short' },
  )).trim();

  return (condensed && condensed.length < input.length) ? condensed : draftText;
}
