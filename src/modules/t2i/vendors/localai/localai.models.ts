import type { DT2IProfileLocalAI } from '../../t2i.types';


/** What each unset LocalAI setting means, filled in per request. */
export const LOCALAI_IMAGE_AUTO = {
  model: 'stablediffusion',
  size: '512x512',
} as const satisfies Required<DT2IProfileLocalAI>;
