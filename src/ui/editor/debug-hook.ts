import type { EditorStore } from '../../editor/store.ts';
import type { Point } from '../../units/index.ts';

/** Dev only: lets Playwright read the document and find sheet points on screen. */
export interface EcdeDebug {
  readonly store: EditorStore;
  /** Sheet point (hundredths of a mm) → client px. */
  readonly toClient: (p: Point) => Point;
  /** True once the sheet has been fitted into the canvas: before that client points are off. */
  readonly ready: () => boolean;
  /** Canvas zoom, %. */
  readonly zoom: () => number;
  /** Id of the open document (changes when a conflict moves the editor on to a copy). */
  readonly docId: () => string;
  /** Send unsaved changes to the server now. */
  readonly flush: () => Promise<void>;
}

declare global {
  interface Window {
    ecdeDebug?: EcdeDebug;
  }
}
