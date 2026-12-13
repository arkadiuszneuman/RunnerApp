import Box from '@mui/material/Box';
import Skeleton from '@mui/material/Skeleton';

/** Placeholder for a run/activity detail page while it loads: hero, stat tiles, a chart. */
export default function DetailSkeleton() {
  return (
    <>
      <Skeleton variant="rounded" height={170} sx={{ borderRadius: '20px', mb: 1.5 }} />
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' },
          gap: 1.5,
          mb: 1.5,
        }}
      >
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} variant="rounded" height={96} sx={{ borderRadius: '20px' }} />
        ))}
      </Box>
      <Skeleton variant="rounded" height={320} sx={{ borderRadius: '20px' }} />
    </>
  );
}
