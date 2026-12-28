import type { ReactElement } from 'react';
import { ui } from '../strings.ts';
import type { DocTheme } from './use-doc-theme.ts';

/** Theme is list metadata, not part of the drawing: the choice moves the document at once, no undo. */
export function ThemeField({ theme }: { theme: DocTheme }): ReactElement {
  const { themes, offline, value, busy, error, choose } = theme;
  return (
    <>
      <label>
        {ui.editor.theme}
        <select
          value={value}
          onChange={(e) => choose(e.target.value)}
          disabled={themes === null || busy}
          title={offline ? ui.editor.themeOffline : ui.editor.themeHint}
          data-testid="theme-select"
        >
          <option value="">{ui.editor.noTheme}</option>
          {themes?.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {error !== undefined ? (
        <p className="error" role="alert" data-testid="theme-error">
          {error}
        </p>
      ) : (
        offline && <p className="hint">{ui.editor.themeOffline}</p>
      )}
    </>
  );
}
