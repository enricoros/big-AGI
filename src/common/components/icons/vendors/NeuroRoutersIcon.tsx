import * as React from 'react';

import { SvgIcon, SvgIconProps } from '@mui/joy';

/**
 * NeuroRouters brandmark: single input node routing to three model nodes.
 */
export function NeuroRoutersIcon(props: SvgIconProps) {
  return <SvgIcon viewBox='0 0 32 32' width='24' height='24' fill='none' {...props}>
    <path d='M10 16h11' fill='none' stroke='currentColor' strokeWidth={2.2} strokeLinecap='round' />
    <path d='M10 16C15.5 16 16.5 7 22 7' fill='none' stroke='currentColor' strokeWidth={2.2} strokeLinecap='round' />
    <path d='M10 16C15.5 16 16.5 25 22 25' fill='none' stroke='currentColor' strokeWidth={2.2} strokeLinecap='round' />
    <circle cx={7} cy={16} r={3.3} fill='currentColor' />
    <circle cx={24} cy={7} r={2.4} fill='currentColor' />
    <circle cx={24} cy={16} r={2.4} fill='currentColor' />
    <circle cx={24} cy={25} r={2.4} fill='currentColor' />
  </SvgIcon>;
}
