import * as React from 'react';

import { SvgIcon, SvgIconProps } from '@mui/joy';

/**
 * NexRoute mark - two offset squares and a node, the service's own logo (nexroute.run), wordmark removed.
 */
export function NexRouteIcon(props: SvgIconProps) {
  return <SvgIcon viewBox='0 0 32 32' width='24' height='24' fill='none' stroke='currentColor' strokeWidth={1.5} {...props}>
    <g transform='translate(2 2)'>
      <rect x='3.25' y='6.5' width='10.5' height='10.5' rx='1.75' />
      <rect x='7.75' y='11' width='10.5' height='10.5' rx='1.75' strokeOpacity={0.38} />
      <circle cx='3.25' cy='11.75' r='2.1' fill='currentColor' stroke='none' />
      <path d='M19.5 12h7.5M19.5 15.5h5M19.5 19h2.75' strokeLinecap='round' />
    </g>
  </SvgIcon>;
}
