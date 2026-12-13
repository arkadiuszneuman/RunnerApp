import { ReactNode } from 'react';
import Typography from '@mui/material/Typography';
import type { SxProps, Theme } from '@mui/material/styles';
import { displayFont } from '../theme';

/** The heading at the top of a card (charts, tables, settings) — one style on every page. */
export const cardTitleSx = {
  fontFamily: displayFont,
  fontWeight: 600,
  fontSize: '1.15rem',
  lineHeight: 1.2,
} as const;

export default function CardTitle({
  children,
  sx,
}: Readonly<{ children: ReactNode; sx?: SxProps<Theme> }>) {
  return (
    <Typography component="h3" sx={[{ ...cardTitleSx, mb: 1 }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {children}
    </Typography>
  );
}
