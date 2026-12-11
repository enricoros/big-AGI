import * as React from 'react';

import { SvgIcon, SvgIconProps } from '@mui/joy';

// Vuto: a geometric V
export function VutoIcon(props: SvgIconProps) {
  return <SvgIcon viewBox='0 0 24 24' width='24' height='24' strokeWidth={0} stroke='none' fill='currentColor' {...props}>
    <path fillRule='evenodd' clipRule='evenodd'
          d='M2.5 4h4.2l5.3 11.1L17.3 4h4.2L12 20.5 2.5 4Z' />
  </SvgIcon>;
}
