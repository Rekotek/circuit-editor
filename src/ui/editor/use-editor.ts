import { useSyncExternalStore } from 'react';
import type { EditorState, EditorStore } from '../../editor/store.ts';

export function useEditor(store: EditorStore): EditorState {
  return useSyncExternalStore(store.subscribe, store.getState);
}
