import * as React from 'react';

import { SvgIcon, SvgIconProps } from '@mui/joy';

/*
 * UncensoredLabs braces mark (derived from Lucide Braces, ISC License).
 */
export function UncensoredLabsIcon(props: SvgIconProps) {
  return <SvgIcon viewBox='0 0 24 24' width='24' height='24' fill='none' stroke='currentColor' strokeWidth={1.5} strokeLinecap='round' strokeLinejoin='round' {...props}>
    <path fill='none' d='M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1' />
    <path fill='none' d='M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1' />
  </SvgIcon>;
}
