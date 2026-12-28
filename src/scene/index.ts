export * from './types.ts';
export * from './style.ts';
export * from './build.ts';
export * from './pages.ts';
export * from './control-sheet.ts';
export * from './label-placement.ts';
export * from './scale-bar.ts';
export * from './text-outlines.ts';

// What the renderers need from lower layers: they import only from scene (CLAUDE.md, architecture).
export { layoutFeatures, type FontId, type FontSet } from '../text/index.ts';
export { compose, hmmToMm, hmmToPt, invert, PT_PER_HMM, type Matrix } from '../units/index.ts';
export * from './document-scene.ts';
export * from './approval-sheet.ts';
