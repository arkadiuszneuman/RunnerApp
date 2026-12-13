import { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import { useDeferredMount } from '../charts/useDeferredMount';
import { MAX_STAGGER, enter } from '../theme';
import CardTitle from './CardTitle';

/** A titled card holding one chart; `wide` spans the whole row of a two-column grid. */
export default function ChartCard({
  title,
  height = 260,
  wide,
  index,
  deferIndex = 0,
  children,
}: Readonly<{
  title: string;
  height?: number;
  wide?: boolean;
  index: number;
  /** Charts mount `deferIndex` animation frames after this card first renders — see useDeferredMount. */
  deferIndex?: number;
  children: ReactNode;
}>) {
  const ready = useDeferredMount(deferIndex);
  return (
    <Paper
      variant="outlined"
      sx={{
        p: 2,
        gridColumn: wide ? '1 / -1' : undefined,
        minWidth: 0,
        ...enter(Math.min(index, MAX_STAGGER)),
      }}
    >
      <CardTitle>{title}</CardTitle>
      <Box sx={{ height }}>{ready ? children : null}</Box>
    </Paper>
  );
}
