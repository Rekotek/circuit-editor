import { useCallback, useEffect, useState } from 'react';
import { isUnreachable } from '../../storage/api.ts';
import type { Theme } from '../../storage/contract.ts';
import { api, engine } from '../services.ts';
import { ui } from '../strings.ts';

/** The theme of the open document and the themes to choose from. */
export interface DocTheme {
  /** Null while loading or without a connection. */
  readonly themes: readonly Theme[] | null;
  readonly offline: boolean;
  /** '' is «Без темы». */
  readonly value: string;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly choose: (themeId: string) => void;
}

/**
 * Kept by the editor, not by the sheet panel: the panel is rebuilt on every change of the
 * selection, the themes are read once per opened document.
 */
export function useDocTheme(docId: string): DocTheme {
  const [themes, setThemes] = useState<readonly Theme[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    const load = () =>
      Promise.all([api.listThemes(), engine.themeOf(docId)]).then(
        ([list, themeId]) => {
          if (!live) return;
          setThemes(list);
          setOffline(false);
          // A theme deleted meanwhile shows as «Без темы», as in the list.
          setValue(themeId !== null && list.some((t) => t.id === themeId) ? themeId : '');
        },
        () => live && setOffline(true),
      );
    void load();
    // Opened without a connection: the field comes back with it, as saving does.
    const online = () => {
      if (live) void load();
    };
    window.addEventListener('online', online);
    return () => {
      live = false;
      window.removeEventListener('online', online);
    };
  }, [docId]);

  const choose = useCallback(
    (next: string) => {
      const before = value;
      setValue(next);
      setBusy(true);
      setError(undefined);
      engine
        .setTheme(docId, next === '' ? null : next)
        .catch((e: unknown) => {
          setValue(before);
          setError(
            isUnreachable(e) ? ui.editor.themeOffline : `${ui.editor.themeError}: ${String(e)}`,
          );
        })
        .finally(() => setBusy(false));
    },
    [docId, value],
  );

  return { themes, offline, value, busy, error, choose };
}
