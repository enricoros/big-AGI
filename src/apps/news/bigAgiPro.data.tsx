import * as React from 'react';

import { Button, Card, CardContent, Typography } from '@mui/joy';
import RocketLaunchRounded from '@mui/icons-material/RocketLaunchRounded';

import { Link } from '~/common/components/Link';
import { clientUtmSource } from '~/common/util/pwaUtils';


export const bigAgiProUrl = 'https://big-agi.com' + clientUtmSource('upgrade');

export function BigAgiProNewsCallout() {
  return (
    <Card variant='solid' color='primary' invertedColors>
      <CardContent sx={{ gap: 2 }}>
        <Typography level='title-lg'>Big-AGI Pro ✨ - Now Live</Typography>

        <Typography level='title-sm' sx={{ lineHeight: 'xl' }}>
          Experience the <b>next generation of Big-AGI</b> with <b>Beam 2</b>, <b>Personas</b>, and <b>Cloud Sync</b> to never lose data.
        </Typography>

        <Button
          size='lg'
          fullWidth
          variant='solid'
          color='neutral'
          endDecorator={<RocketLaunchRounded />}
          component={Link}
          href={bigAgiProUrl}
          noLinkStyle
          target='_blank'
        >
          Big-AGI Pro
        </Button>
      </CardContent>
    </Card>
  );
}