import type { ReactElement } from 'react';
import { isMacPlatform } from '../../editor/keys.ts';
import { useModal } from '../focus.ts';
import { ui } from '../strings.ts';
import { pressLabel, shortcutGroups } from './shortcuts.ts';

/** Every key of the editor (SPEC §2.6), with the names of this computer's system. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }): ReactElement {
  const backdrop = useModal();
  const isMac = isMacPlatform(navigator.platform);
  const S = ui.editor.shortcuts;
  return (
    <div ref={backdrop} className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog shortcuts-dialog"
        role="dialog"
        aria-label={S.heading}
        onClick={(e) => e.stopPropagation()}
        data-testid="shortcuts"
      >
        <strong>{S.heading}</strong>
        <p className="hint">{S.layout}</p>
        {shortcutGroups(isMac).map((group) => (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.rows.map((row) => (
                <div key={row.label} style={{ display: 'contents' }}>
                  <dt>{row.label}</dt>
                  <dd>
                    {row.keys.map((key) => (
                      <kbd key={pressLabel(key, isMac)}>{pressLabel(key, isMac)}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <div className="buttons">
          <button onClick={onClose} autoFocus data-testid="shortcuts-close">
            {ui.editor.close}
          </button>
        </div>
      </div>
    </div>
  );
}
