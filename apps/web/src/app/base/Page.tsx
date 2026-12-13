'use client';

import { ReactNode, isValidElement, useLayoutEffect } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useSetAtom } from 'jotai';
import BackButton from './BackButton';
import { PAGE_WIDTH, PageWidth, pageWidthAtom } from './pageWidth';

/**
 * Common page frame: centered column, entrance animation (replays on every
 * navigation since pages remount), and an optional back/eyebrow/title/action header.
 *
 * `width` is published to `pageWidthAtom` so the top bar lines up with the page. A layout
 * effect, not a render-time value: with `cacheComponents` a hidden page stays mounted, and its
 * effects re-run when it's shown again — so the page on screen is always the last one to set it.
 */
export default function Page({
  title,
  eyebrow,
  action,
  back,
  backLabel,
  width = 'narrow',
  children,
}: Readonly<{
  title?: ReactNode;
  eyebrow?: ReactNode;
  /** One or more buttons on the right of the title; they wrap under it on narrow screens. */
  action?: ReactNode;
  /** Where the back button goes (a route), or what it does. No button without it. */
  back?: string | (() => void);
  backLabel?: string;
  width?: PageWidth;
  children: ReactNode;
}>) {
  const setPageWidth = useSetAtom(pageWidthAtom);
  useLayoutEffect(() => setPageWidth(width), [setPageWidth, width]);

  return (
    <Box
      sx={{
        maxWidth: PAGE_WIDTH[width],
        mx: 'auto',
        animation: 'fade-up 600ms var(--ease-out) backwards',
      }}
    >
      {(title || action || back) && (
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            columnGap: 2,
            rowGap: 1.5,
            mt: 1,
            mb: 2.5,
          }}
        >
          <Box
            sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flex: '1 1 12rem', minWidth: 0 }}
          >
            {back && <BackButton to={back} label={backLabel} />}
            <Box sx={{ minWidth: 0, flex: 1 }}>
              {eyebrow && (
                <Typography variant="overline" component="p" sx={{ color: 'primary.main' }}>
                  {eyebrow}
                </Typography>
              )}
              {title && (
                // A component title (e.g. the program builder's inline-rename field, which turns
                // into a <div> input) can't sit inside an <h1>: keep the heading role on a div.
                <Typography
                  variant="h4"
                  {...(isValidElement(title)
                    ? { component: 'div', role: 'heading', 'aria-level': 1 }
                    : { component: 'h1' })}
                  sx={{ overflowWrap: 'anywhere' }}
                >
                  {title}
                </Typography>
              )}
            </Box>
          </Box>
          {/* Stays beside the title down to ~12rem of title room, then wraps below it. */}
          {action && (
            <Box
              sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, ml: 'auto' }}
            >
              {action}
            </Box>
          )}
        </Box>
      )}
      {children}
    </Box>
  );
}
