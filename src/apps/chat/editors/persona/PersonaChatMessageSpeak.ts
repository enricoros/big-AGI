import type { AixChatGenerateContent_DMessageGuts } from '~/modules/aix/client/aix.client';
import { speakText } from '~/modules/speex/speex.client';

import { isTextContentFragment } from '~/common/stores/chat/chat.fragments';

import type { PersonaProcessorInterface } from '../chat-persona';


export type AutoSpeakType = 'off' | 'firstLine' | 'all';


export class PersonaChatMessageSpeak implements PersonaProcessorInterface {
  private spokenLine: boolean = false;

  constructor(private autoSpeakType: AutoSpeakType) {
  }

  handleMessage(accumulatedMessage: Partial<AixChatGenerateContent_DMessageGuts>, messageComplete: boolean) {
    if (this.autoSpeakType === 'off' || this.spokenLine) return;

    // Speak the text fragments in order - a reply may open with reasoning, and text after a hosted tool is its own fragment
    const text = (accumulatedMessage.fragments ?? []).filter(isTextContentFragment).map(fragment => fragment.part.text).join('\n\n');
    if (!text)
      return;

    if (!messageComplete)
      this.#handleTextSoFar(text);
    else
      this.#finalizeText(text);
  }


  #handleTextSoFar(textSoFar: string): void {
    // 📢 TTS: first-line
    if (this.autoSpeakType === 'firstLine') {
      const cutPoint = this.#findLastCutPoint(textSoFar);
      if (cutPoint > 100 && cutPoint < 400) {
        const firstParagraph = textSoFar.substring(0, cutPoint);
        this.#speak(firstParagraph);
      }
    }
  }

  #finalizeText(fullText: string): void {
    if (fullText.length > 0) {
      this.#speak(fullText);
    }
  }

  #findLastCutPoint(text: string): number {
    let cutPoint = text.lastIndexOf('\n');
    if (cutPoint < 0)
      cutPoint = text.lastIndexOf('. ');
    return cutPoint;
  }

  #speak(text: string) {
    console.log('📢 TTS:', text);
    this.spokenLine = true;
    // fire/forget: we don't want to stall streaming
    void speakText(text, undefined, { label: 'Chat message' });
  }
}
