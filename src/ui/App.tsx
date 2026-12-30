import { useEffect, useState, type ReactElement } from 'react';
import { ApiError, OfflineError } from '../storage/api.ts';
import type { SignedIn, User } from '../storage/contract.ts';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { LoginPage } from './auth/LoginPage.tsx';
import { errorMessage } from './library/errors.ts';
import { EditorPage } from './editor/EditorPage.tsx';
import { ViewerPage } from './editor/ViewerPage.tsx';
import { LabPage } from './LabPage.tsx';
import { LibraryPage } from './library/LibraryPage.tsx';
import { SharedPage } from './library/SharedPage.tsx';
import { UsersPage } from './library/UsersPage.tsx';
import { useRoute, type Route } from './router.ts';
import { api, rememberedUser, startSession, user as sessionUser } from './services.ts';
import { ui } from './strings.ts';

type Auth =
  | { readonly kind: 'checking' }
  | { readonly kind: 'in'; readonly user: User }
  | { readonly kind: 'out'; readonly notice?: string };

/**
 * Who uses the application: asked from the server at start. Without a connection the user who
 * signed in last on this computer works with their cache. A 401 later (the session ran out)
 * shows the login form over the page; what waits to be sent stays in the cache.
 */
function useAuth(): [Auth, (signed: SignedIn) => void] {
  const [auth, setAuth] = useState<Auth>({ kind: 'checking' });
  useEffect(() => {
    let live = true;
    api.onUnauthorized = () => {
      if (live && sessionUser) setAuth({ kind: 'out', notice: ui.auth.expired });
    };
    void (async () => {
      let next: Auth;
      try {
        const me = await api.me();
        await startSession(me.user, me.shortSession);
        next = { kind: 'in', user: me.user };
      } catch (e) {
        const last = rememberedUser();
        if (e instanceof OfflineError && last) {
          await startSession(last);
          next = { kind: 'in', user: last };
        } else if (e instanceof OfflineError) next = { kind: 'out', notice: ui.auth.offline };
        else if (e instanceof ApiError && e.status === 401) next = { kind: 'out' };
        else next = { kind: 'out', notice: errorMessage(e) };
      }
      if (live) setAuth(next);
    })();
    return () => {
      live = false;
      api.onUnauthorized = undefined;
    };
  }, []);
  const signedIn = ({ user: next, shortSession }: SignedIn) => {
    // Another user on this computer: the page starts afresh, nothing of the first one stays.
    if (sessionUser && sessionUser.id !== next.id) {
      void startSession(next, shortSession).then(() => window.location.assign('/'));
      return;
    }
    void startSession(next, shortSession).then(() => setAuth({ kind: 'in', user: next }));
  };
  return [auth, signedIn];
}

export function App(): ReactElement {
  const route = useRoute();
  const [auth, signedIn] = useAuth();
  useEffect(() => {
    // Ask the browser not to evict the cache and the queue of unsent changes (ADR-008).
    void navigator.storage?.persist?.();
  }, []);
  // The key takes the crash screen away when the user goes to another page ("back" too).
  return (
    <ErrorBoundary key={'id' in route ? `${route.page}/${route.id}` : route.page}>
      <Page route={route} auth={auth} onSignedIn={signedIn} />
    </ErrorBoundary>
  );
}

function Page({
  route,
  auth,
  onSignedIn,
}: {
  route: Route;
  auth: Auth;
  onSignedIn: (signed: SignedIn) => void;
}): ReactElement {
  if (route.page === 'lab') return <LabPage />;
  if (auth.kind === 'checking') return <p className="loading">{ui.auth.checking}</p>;
  if (auth.kind === 'out') return <LoginPage notice={auth.notice} onSignedIn={onSignedIn} />;
  if (route.page === 'editor') return <EditorPage key={route.id} id={route.id} />;
  if (route.page === 'viewer') return <ViewerPage key={route.id} id={route.id} />;
  if (route.page === 'shared') return <SharedPage />;
  if (route.page === 'users') return <UsersPage />;
  return <LibraryPage search={route.search} />;
}
