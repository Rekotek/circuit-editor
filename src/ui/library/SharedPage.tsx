import { useEffect, useState, type ReactElement } from 'react';
import { isUnreachable } from '../../storage/api.ts';
import type { SharedDoc } from '../../storage/contract.ts';
import { UserMenu } from '../auth/UserMenu.tsx';
import { navigate, viewPath } from '../router.ts';
import { api, formatDateTime, user } from '../services.ts';
import { ui } from '../strings.ts';
import { ConfirmDialog } from './dialogs.tsx';
import { errorMessage } from './errors.ts';

const S = ui.shared;
const L = ui.library;

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly docs: readonly SharedDoc[] }
  | { readonly kind: 'error'; readonly message: string };

/** «Схемы других»: what other users opened for everybody; for the admin, every student's schematic. */
export function SharedPage(): ReactElement {
  const [state, setState] = useState<State>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    api.listShared().then(
      (docs) => live && setState({ kind: 'ready', docs }),
      (e: unknown) =>
        live &&
        setState({ kind: 'error', message: isUnreachable(e) ? S.offline : errorMessage(e) }),
    );
    return () => {
      live = false;
    };
  }, []);

  const admin = user?.role === 'admin';
  /** The admin closes a student's open schematic (ADR-047): asked first, then told. */
  const [closing, setClosing] = useState<SharedDoc>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const close = async (doc: SharedDoc) => {
    setClosing(undefined);
    setBusy(true);
    setNotice(undefined);
    setFailure(undefined);
    try {
      const meta = await api.setVisibility(doc.id, 'private');
      // The admin still reads it: it stays in the list, now marked as closed.
      setState((s) =>
        s.kind === 'ready'
          ? { ...s, docs: s.docs.map((d) => (d.id === doc.id ? { ...d, ...meta } : d)) }
          : s,
      );
      setNotice(S.closedNotice(doc.title));
    } catch (e) {
      setFailure(isUnreachable(e) ? S.offline : errorMessage(e));
    }
    setBusy(false);
  };
  return (
    <div className="library" data-testid="shared">
      <header className="library-head">
        <h1>{S.title}</h1>
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
          data-testid="to-library"
        >
          {S.mine}
        </a>
        <span className="spacer" />
        <UserMenu online={state.kind === 'ready'} />
      </header>
      <main className="library-main single">
        {state.kind === 'loading' && <p className="loading">{S.loading}</p>}
        {state.kind === 'error' && (
          <p className="error" role="alert">
            {state.message}
          </p>
        )}
        {state.kind === 'ready' && (
          <>
            <p className="hint">{admin ? S.hintAdmin : S.hint}</p>
            {failure && (
              <p className="error" role="alert" data-testid="shared-error">
                {failure}
              </p>
            )}
            {notice && (
              <p className="notice" role="status" data-testid="shared-notice">
                {notice}
              </p>
            )}
            {state.docs.length === 0 ? (
              <p className="hint" data-testid="shared-empty">
                {S.empty}
              </p>
            ) : (
              <table className="library-table">
                <thead>
                  <tr>
                    <th>{L.colTitle}</th>
                    <th>{S.colOwner}</th>
                    <th>{L.colFormat}</th>
                    <th>{L.colUpdated}</th>
                    {admin && <th>{S.colActions}</th>}
                  </tr>
                </thead>
                <tbody>
                  {state.docs.map((d) => (
                    <tr key={d.id} data-testid="shared-row" data-doc-id={d.id}>
                      <td>
                        <a
                          href={viewPath(d.id)}
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                            e.preventDefault();
                            navigate(viewPath(d.id));
                          }}
                        >
                          {d.title}
                        </a>
                        {d.subtitle && <div className="muted">{d.subtitle}</div>}
                        {d.visibility === 'private' && (
                          <span className="badge" data-testid="shared-closed">
                            {S.closed}
                          </span>
                        )}
                      </td>
                      <td>{d.ownerName}</td>
                      <td>{L.formatName(d.sheetFormat, d.orientation)}</td>
                      <td>{formatDateTime(d.updatedAt)}</td>
                      {admin && (
                        <td className="actions">
                          {d.visibility === 'shared' && (
                            <button
                              className="btn btn-quiet"
                              onClick={() => setClosing(d)}
                              disabled={busy}
                              data-testid="shared-close"
                            >
                              {S.close}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </main>
      {closing && (
        <ConfirmDialog
          title={S.closeTitle}
          text={S.closeText(closing.title, closing.ownerName)}
          confirm={S.closeOk}
          onCancel={() => setClosing(undefined)}
          onConfirm={() => void close(closing)}
        />
      )}
    </div>
  );
}
