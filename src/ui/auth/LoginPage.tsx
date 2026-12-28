import { useState, type FormEvent, type ReactElement } from 'react';
import { ApiError, OfflineError } from '../../storage/api.ts';
import type { SignedIn } from '../../storage/contract.ts';
import { errorMessage } from '../library/errors.ts';
import { api } from '../services.ts';
import { ui } from '../strings.ts';
import { loadSharedComputer, saveSharedComputer } from './shared-computer.ts';

const A = ui.auth;

/** Login and password (ADR-042, docs/DECISIONS.md). `notice` says why the form is shown again. */
export function LoginPage({
  notice,
  onSignedIn,
}: {
  notice?: string;
  onSignedIn: (signed: SignedIn) => void;
}): ReactElement {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [shared, setShared] = useState(loadSharedComputer);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      onSignedIn(await api.login(login, password, shared));
    } catch (err) {
      setPassword('');
      if (err instanceof ApiError && err.code === 'too-many-attempts') {
        const after = err.payload.retryAfter;
        setError(A.tooMany(typeof after === 'number' ? after : 900));
      } else if (err instanceof ApiError && err.status === 401) setError(A.badLogin);
      else if (err instanceof OfflineError) setError(A.offline);
      else setError(errorMessage(err));
    }
    setBusy(false);
  };

  return (
    <div className="login" data-testid="login">
      <form className="login-box" onSubmit={(e) => void submit(e)}>
        <h1>{A.app}</h1>
        {notice && (
          <p className="banner" role="status" data-testid="login-notice">
            {notice}
          </p>
        )}
        <label className="field">
          {A.login}
          <input
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            data-testid="login-name"
          />
        </label>
        <label className="field">
          {A.password}
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            data-testid="login-password"
          />
        </label>
        <label className="check" title={A.sharedComputerHint}>
          <input
            type="checkbox"
            checked={shared}
            onChange={(e) => {
              setShared(e.target.checked);
              saveSharedComputer(e.target.checked);
            }}
            data-testid="login-shared"
          />
          {A.sharedComputer}
        </label>
        {error && (
          <p className="error" role="alert" data-testid="login-error">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy || login.trim() === '' || password === ''}
          data-testid="login-submit"
        >
          {A.submit}
        </button>
      </form>
    </div>
  );
}
