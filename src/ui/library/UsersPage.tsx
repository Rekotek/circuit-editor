import { useCallback, useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { ApiError } from '../../storage/api.ts';
import { isStrongPassword, loginSchema, type Account } from '../../storage/contract.ts';
import { UserMenu } from '../auth/UserMenu.tsx';
import { Menu, MenuItem } from '../Menu.tsx';
import { navigate } from '../router.ts';
import { api, formatDateTime, user } from '../services.ts';
import { ui } from '../strings.ts';
import { ConfirmDialog, PromptDialog } from './dialogs.tsx';
import { errorMessage } from './errors.ts';

const U = ui.users;

type Modal =
  | { kind: 'rename'; account: Account }
  | { kind: 'password'; account: Account }
  | { kind: 'block'; account: Account };

function accountError(e: unknown): string {
  if (e instanceof ApiError && e.code === 'login-taken') return U.errors.loginTaken;
  return errorMessage(e);
}

/** «Ученики» (admin only): add a student, rename, set a new password, block. */
export function UsersPage(): ReactElement {
  const [accounts, setAccounts] = useState<readonly Account[]>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [modal, setModal] = useState<Modal>();

  const reload = useCallback(async () => {
    try {
      setAccounts(await api.listAccounts());
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    let live = true;
    api.listAccounts().then(
      (list) => live && setAccounts(list),
      (e: unknown) => live && setError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  const change = async (
    account: Account,
    patch: { displayName?: string; password?: string; disabled?: boolean },
    done?: string,
  ): Promise<string | undefined> => {
    try {
      await api.updateAccount(account.id, patch);
    } catch (e) {
      return accountError(e);
    }
    setModal(undefined);
    setError(undefined);
    setNotice(done);
    await reload();
    return undefined;
  };

  const me = user;
  if (me?.role !== 'admin') {
    return (
      <div className="loading">
        <p className="error" role="alert">
          {ui.library.errors.unknown}
        </p>
      </div>
    );
  }

  return (
    <div className="library" data-testid="users">
      <header className="library-head">
        <h1>{U.title}</h1>
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
          data-testid="to-library"
        >
          {U.back}
        </a>
        <span className="spacer" />
        <UserMenu online />
      </header>
      <main className="library-main single">
        {error && (
          <p className="error" role="alert" data-testid="users-error">
            {error}
          </p>
        )}
        {notice && (
          <p className="notice" role="status" data-testid="users-notice">
            {notice}
          </p>
        )}
        <AddStudent
          onAdded={async (account) => {
            setError(undefined);
            setNotice(U.created(account.login));
            await reload();
          }}
        />
        {!accounts ? (
          <p className="loading">{U.loading}</p>
        ) : (
          <table className="library-table" data-testid="users-table">
            <thead>
              <tr>
                <th>{U.colName}</th>
                <th>{U.colLogin}</th>
                <th>{U.colRole}</th>
                <th>{U.colState}</th>
                <th>{U.colCreated}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const self = a.id === me.id;
                return (
                  <tr key={a.id} data-testid="user-row" data-login={a.login}>
                    <td>
                      {a.displayName} {self && <span className="muted">{U.you}</span>}
                    </td>
                    <td>{a.login}</td>
                    <td className="muted">{a.role === 'admin' ? U.admin : U.student}</td>
                    <td className={a.disabled ? 'error' : 'muted'} data-testid="user-state">
                      {a.disabled ? U.blocked : a.hasPassword ? U.active : U.noPassword}
                    </td>
                    <td className="muted">{formatDateTime(a.createdAt)}</td>
                    <td className="actions">
                      <Menu label="⋯" testId="user-menu-row" buttonClass="quiet">
                        <MenuItem
                          onSelect={() => setModal({ kind: 'rename', account: a })}
                          testId="user-rename"
                        >
                          {U.rename}
                        </MenuItem>
                        {/* The own password changes with the current one (user menu). */}
                        {!(self && a.hasPassword) && (
                          <MenuItem
                            onSelect={() => setModal({ kind: 'password', account: a })}
                            testId="user-password"
                          >
                            {U.resetPassword}
                          </MenuItem>
                        )}
                        {!self && (
                          <MenuItem
                            onSelect={() =>
                              a.disabled
                                ? void change(a, { disabled: false })
                                : setModal({ kind: 'block', account: a })
                            }
                            danger={!a.disabled}
                            testId="user-block"
                          >
                            {a.disabled ? U.unblock : U.block}
                          </MenuItem>
                        )}
                      </Menu>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </main>
      {modal?.kind === 'rename' && (
        <PromptDialog
          title={U.renameTitle}
          label={U.name}
          initial={modal.account.displayName}
          submit={ui.auth.save}
          onSubmit={(text) =>
            text.trim() === ''
              ? Promise.resolve(U.errors.nameEmpty)
              : change(modal.account, { displayName: text.trim() })
          }
          onCancel={() => setModal(undefined)}
        />
      )}
      {modal?.kind === 'password' && (
        <PromptDialog
          title={U.resetTitle(modal.account.displayName)}
          label={U.passwordHint}
          initial=""
          submit={ui.auth.save}
          onSubmit={(text) =>
            !isStrongPassword(text)
              ? Promise.resolve(ui.auth.weakPassword)
              : change(modal.account, { password: text }, U.resetDone(modal.account.displayName))
          }
          onCancel={() => setModal(undefined)}
        />
      )}
      {modal?.kind === 'block' && (
        <ConfirmDialog
          title={U.blockTitle}
          text={U.blockText(modal.account.displayName)}
          confirm={U.block}
          danger
          onConfirm={() => void change(modal.account, { disabled: true })}
          onCancel={() => setModal(undefined)}
        />
      )}
    </div>
  );
}

function AddStudent({ onAdded }: { onAdded: (a: Account) => Promise<void> }): ReactElement {
  const [login, setLogin] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!loginSchema.safeParse(login).success) return setError(U.errors.badLogin);
    if (name.trim() === '') return setError(U.errors.nameEmpty);
    if (!isStrongPassword(password)) return setError(ui.auth.weakPassword);
    setBusy(true);
    setError(undefined);
    try {
      const account = await api.createAccount(login.trim(), name.trim(), password);
      setLogin('');
      setName('');
      setPassword('');
      await onAdded(account);
    } catch (err) {
      setError(accountError(err));
    }
    setBusy(false);
  };

  return (
    <form className="add-student" onSubmit={(e) => void submit(e)} data-testid="add-student">
      <strong>{U.add}</strong>
      <label className="field">
        {U.name}
        <input value={name} onChange={(e) => setName(e.target.value)} data-testid="new-name" />
      </label>
      <label className="field" title={U.loginHint}>
        {U.login}
        <input
          value={login}
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setLogin(e.target.value)}
          data-testid="new-login"
        />
      </label>
      <label className="field" title={U.passwordHint}>
        {U.password}
        <input
          value={password}
          autoComplete="new-password"
          onChange={(e) => setPassword(e.target.value)}
          data-testid="new-password"
        />
      </label>
      <button type="submit" className="btn btn-primary" disabled={busy} data-testid="new-create">
        {U.create}
      </button>
      {error && (
        <p className="error" role="alert" data-testid="add-student-error">
          {error}
        </p>
      )}
    </form>
  );
}
