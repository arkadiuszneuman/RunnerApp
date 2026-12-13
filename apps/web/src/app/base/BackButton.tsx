import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import IconButton from '@mui/material/IconButton';
import Link from 'next/link';
import { glass } from '../theme';

/** The round glass back button every sub-page shows left of its title. */
export default function BackButton({
  to,
  label = 'Back',
  disabled,
}: Readonly<{ to: string | (() => void); label?: string; disabled?: boolean }>) {
  const sx = {
    ...glass,
    width: 40,
    height: 40,
    flexShrink: 0,
    '&.Mui-disabled': { opacity: 0.35 },
  };
  return typeof to === 'string' ? (
    <IconButton component={Link} href={to} aria-label={label} disabled={disabled} sx={sx}>
      <ArrowBackRoundedIcon fontSize="small" />
    </IconButton>
  ) : (
    <IconButton onClick={to} aria-label={label} disabled={disabled} sx={sx}>
      <ArrowBackRoundedIcon fontSize="small" />
    </IconButton>
  );
}
