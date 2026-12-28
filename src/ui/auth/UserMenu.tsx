import { useState, type ReactElement } from 'react';
import { ApiError } from '../../storage/api.ts';
import { isStrongPassword } from '../../storage/contract.ts';
import { Menu, MenuItem, MenuSeparator } from '../Menu.tsx';
import { navigate } from '../router.ts';
import { api, engine, signOut, unsentCount, user } from '../services.ts';
import { ui } from '../strings.ts';
import { ConfirmDialog, Dialog } from '../library/dialogs.tsx';
import { errorMessage } from '../library/errors.ts';

const A = ui.auth;

type Modal = { kind: 'password' } | { kind: 'unsent'; count: number };

/** The signed-in user's name, with password, students (admin) and sign-out. */
export function UserMenu({ online }: { online: boolean }): ReactElement | null {
  const [modal, setModal] = useState<Modal>();
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  if (!user) return null;

  /** A failed sign-out (no connection) changes nothing and says so. */
  const out = async () => {
    setModal(undefined);
    try {
      await signOut();
    } catch {
      setNotice(undefined);
      setError(A.signOutOffline);
    }
  };

  const leave = async () => {
    setError(undefined);
    // What waits on this computer goes first; what still waits would be lost.
    await engine.pushAll().catch(() => undefined);
    const count = await unsentCount();
    if (count > 0) setModal({ kind: 'unsent', count });
    else await out();
  };

  return (
    <>
      <Menu label={`${user.displayName} ▾`} testId="user-menu" buttonClass="quiet">
        <MenuItem
          onSelect={() => setModal({ kind: 'password' })}
          disabled={!online}
          testId="change-password"
        >
          {A.changePassword}
        </MenuItem>
        {user.role === 'admin' && (
          <MenuItem onSelect={() => navigate('/users')} disabled={!online} testId="open-users">
            {ui.users.title}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem onSelect={() => void leave()} testId="sign-out">
          {A.signOut}
        </MenuItem>
      </Menu>
      {notice && (
        <span className="notice inline" role="status" data-testid="user-notice">
          {notice}
        </span>
      )}
      {error && (
        <span className="error inline" role="alert" data-testid="user-error">
          {error}
        </span>
      )}
      {modal?.kind === 'unsent' && (
        <ConfirmDialog
          title={A.unsentTitle}
          text={A.unsent(modal.count)}
          confirm={A.signOutAnyway}
          danger
          onConfirm={() => void out()}
          onCancel={() => setModal(undefined)}
        />
      )}
      {modal?.kind === 'password' && (
        <PasswordDialog
          onDone={() => {
            setModal(undefined);
            setNotice(A.passwordChanged);
          }}
          onCancel={() => setModal(undefined)}
        />
      )}
    </>
  );
}

function PasswordDialog({
  onDone,
  onCancel,
}: {
  onDone: () => void;
  onCancel: () => void;
}): ReactElement {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!isStrongPassword(next)) return setError(A.weakPassword);
    if (next !== again) return setError(A.mismatch);
    setBusy(true);
    try {
      await api.changePassword(current, next);
      onDone();
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'bad-password' ? A.badPassword : errorMessage(e),
      );
    }
    setBusy(false);
  };

  const field = (
    label: string,
    value: string,
    set: (v: string) => void,
    auto: string,
    testId: string,
  ) => (
    <label className="field">
      {label}
      <input
        type="password"
        autoComplete={auto}
        value={value}
        onChange={(e) => set(e.target.value)}
        data-testid={testId}
      />
    </label>
  );

  return (
    <Dialog title={A.changePassword} onClose={onCancel} testId="password-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {field(A.currentPassword, current, setCurrent, 'current-password', 'password-current')}
        {field(A.newPassword, next, setNext, 'new-password', 'password-new')}
        {field(A.repeatPassword, again, setAgain, 'new-password', 'password-again')}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="buttons">
          <button type="button" onClick={onCancel}>
            {ui.editor.cancel}
          </button>
          <button type="submit" className="btn-primary" disabled={busy} data-testid="password-save">
            {A.save}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
