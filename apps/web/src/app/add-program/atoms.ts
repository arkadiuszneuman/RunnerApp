import { MultiplyStage } from '@runner/core';
import { atom } from 'jotai';

/**
 * The block open in the editor. `index` is its position in the program (`null` for a new one):
 * blocks from an import or the watch scan have no `id`, so the position is what identifies them.
 */
export type EditingBlock = { index: number | null; block: MultiplyStage };

export const editingSectionAtom = atom<EditingBlock>();
