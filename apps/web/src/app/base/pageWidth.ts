import { atom } from 'jotai';

/** The two content widths: lists and forms read best narrow, charts and details need room. */
export const PAGE_WIDTH = { narrow: 640, wide: 900 } as const;
export type PageWidth = keyof typeof PAGE_WIDTH;

/** Width of the page on screen, so the top bar can line up with it (set by `Page`). */
export const pageWidthAtom = atom<PageWidth>('narrow');
