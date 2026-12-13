import { ReactNode } from 'react';
import Typography from '@mui/material/Typography';
import { displayFont } from '../theme';

/** A heading between groups of cards on a page (above them, not inside one). */
export default function SectionTitle({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <Typography
      component="h2"
      sx={{ fontFamily: displayFont, fontWeight: 700, fontSize: '1.35rem', mt: 3, mb: 1.25 }}
    >
      {children}
    </Typography>
  );
}
