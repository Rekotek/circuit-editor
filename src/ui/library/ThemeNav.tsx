import { useRef, useState, type ReactElement } from 'react';
import { isEnter } from '../../editor/keys.ts';
import { MAX_THEME_NAME_LENGTH, type Theme } from '../../storage/contract.ts';
import { Menu, MenuItem, MenuSeparator } from '../Menu.tsx';
import { ui } from '../strings.ts';

const L = ui.library;

/** The theme being named: a new one, or an existing one by id. */
type Editing = { kind: 'new' } | { kind: 'rename'; id: string };

/**
 * An inline name field: Enter or leaving the field saves, Esc cancels. `onSave` answers with
 * the error message, shown under the field, or undefined when the name is saved.
 */
function NameField({
  initial,
  placeholder,
  testId,
  onSave,
  onCancel,
}: {
  initial: string;
  placeholder?: string;
  testId: string;
  onSave: (name: string) => Promise<string | undefined>;
  onCancel: () => void;
}): ReactElement {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  // Busy while saving; closed once the field is done. A field removed from the page may still
  // get a blur: neither state saves again.
  const state = useRef<'idle' | 'busy' | 'closed'>('idle');
  const close = () => {
    state.current = 'closed';
    onCancel();
  };
  const save = async () => {
    if (state.current !== 'idle') return;
    if (name.trim() === '' || name.trim() === initial) return close();
    state.current = 'busy';
    const message = await onSave(name);
    if (message === undefined) return close();
    setError(message);
    state.current = 'idle';
  };
  return (
    <div className="nav-edit">
      <input
        className="nav-input"
        value={name}
        maxLength={MAX_THEME_NAME_LENGTH}
        placeholder={placeholder}
        aria-label={L.themeName}
        // The field appears on the author's own click: the focus goes there at once.
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (isEnter(e.code)) void save();
          else if (e.code === 'Escape') {
            e.preventDefault();
            close();
          }
        }}
        data-testid={testId}
      />
      {error && (
        <p className="error nav-error" role="alert" data-testid="theme-error">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The themes panel of «Мои схемы» (SPEC §2.1): the filter by theme and the themes themselves —
 * add, rename, order, delete — in one place.
 */
export function ThemeNav({
  themes,
  counts,
  current,
  offline,
  online,
  onSelect,
  onCreate,
  onRename,
  onOrder,
  onDelete,
}: {
  themes: readonly Theme[];
  counts: { all: number; none: number; byTheme: ReadonlyMap<string, number> };
  /** The selected filter: '' all, '-' without a theme, or a theme id. */
  current: string;
  offline: boolean;
  online: boolean;
  onSelect: (value: string) => void;
  /** Both answer with the error message, or undefined when the name is saved. */
  onCreate: (name: string) => Promise<string | undefined>;
  onRename: (theme: Theme, name: string) => Promise<string | undefined>;
  /** The ids of all themes in the new order. */
  onOrder: (ids: string[]) => void;
  onDelete: (theme: Theme) => void;
}): ReactElement {
  const [editing, setEditing] = useState<Editing>();
  const stop = () => setEditing(undefined);
  const swap = (i: number, j: number) => {
    const ids = themes.map((t) => t.id);
    const a = ids[i];
    const b = ids[j];
    if (a === undefined || b === undefined) return;
    ids[i] = b;
    ids[j] = a;
    onOrder(ids);
  };

  const item = (value: string, name: string, count: number) => (
    <button
      className="nav-item"
      aria-current={current === value ? 'page' : undefined}
      onClick={() => onSelect(value)}
      data-testid="theme-nav-item"
      data-theme={value}
    >
      <span className="name" title={name}>
        {name}
      </span>
      <span className="count">{count}</span>
    </button>
  );

  return (
    <nav className="theme-nav" data-testid="theme-nav" aria-label={L.themesCaption}>
      {item('', L.allDocs, counts.all)}
      {!offline && (
        <>
          <div className="nav-caption">{L.themesCaption}</div>
          {themes.map((t, i) =>
            editing?.kind === 'rename' && editing.id === t.id ? (
              <NameField
                key={t.id}
                initial={t.name}
                testId="theme-rename-field"
                onSave={(name) => onRename(t, name)}
                onCancel={stop}
              />
            ) : (
              <div key={t.id} className="nav-row" data-testid={`theme-row-${t.name}`}>
                {item(t.id, t.name, counts.byTheme.get(t.id) ?? 0)}
                <Menu
                  label="⋯"
                  testId="theme-menu"
                  className="nav-menu"
                  buttonClass="quiet"
                  small
                  align="start"
                  title={L.themeMenu}
                  disabled={!online}
                >
                  <MenuItem
                    onSelect={() => setEditing({ kind: 'rename', id: t.id })}
                    testId="theme-rename"
                  >
                    {L.rename}
                  </MenuItem>
                  <MenuItem onSelect={() => swap(i, i - 1)} disabled={i === 0} testId="theme-up">
                    {L.themeUp}
                  </MenuItem>
                  <MenuItem
                    onSelect={() => swap(i, i + 1)}
                    disabled={i === themes.length - 1}
                    testId="theme-down"
                  >
                    {L.themeDown}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem onSelect={() => onDelete(t)} danger testId="theme-delete">
                    {L.deleteItem}
                  </MenuItem>
                </Menu>
              </div>
            ),
          )}
          {item('-', L.noTheme, counts.none)}
          {editing?.kind === 'new' ? (
            <NameField
              initial=""
              placeholder={L.newTheme}
              testId="theme-new-name"
              onSave={onCreate}
              onCancel={stop}
            />
          ) : (
            <button
              className="btn btn-quiet nav-add"
              onClick={() => setEditing({ kind: 'new' })}
              disabled={!online}
              data-testid="theme-add"
            >
              {L.addThemeLink}
            </button>
          )}
        </>
      )}
    </nav>
  );
}
