import { useSyncExternalStore } from 'react';

/**
 * Addresses: `/` — «Мои схемы», `/d/<id>` — the editor, `/v/<id>` — another user's schematic,
 * read only, `/shared` — «Схемы других», `/users` — accounts (admin), `/lab` — the stage 0 bench.
 */
export type Route =
  | { readonly page: 'library'; readonly search: string }
  | { readonly page: 'editor'; readonly id: string }
  | { readonly page: 'viewer'; readonly id: string }
  | { readonly page: 'shared' }
  | { readonly page: 'users' }
  | { readonly page: 'lab' };

const CHANGED = 'ecde:navigate';

/** A malformed %-sequence in a hand-typed address is taken as it is (and finds nothing). */
function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function routeOf(pathname: string, search: string): Route {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/lab') return { page: 'lab' };
  if (path === '/shared') return { page: 'shared' };
  if (path === '/users') return { page: 'users' };
  const doc = /^\/d\/([^/]+)$/.exec(path);
  if (doc?.[1]) return { page: 'editor', id: safeDecode(doc[1]) };
  const view = /^\/v\/([^/]+)$/.exec(path);
  if (view?.[1]) return { page: 'viewer', id: safeDecode(view[1]) };
  return { page: 'library', search };
}

export const docPath = (id: string): string => `/d/${encodeURIComponent(id)}`;
export const viewPath = (id: string): string => `/v/${encodeURIComponent(id)}`;

/**
 * Go to another address without reloading the page. `silent` only rewrites the address bar:
 * the page on screen stays as it is (the editor moving on to the copy made on a conflict).
 */
export function navigate(path: string, opts: { replace?: boolean; silent?: boolean } = {}): void {
  if (opts.replace) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
  if (!opts.silent) window.dispatchEvent(new Event(CHANGED));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(CHANGED, listener);
  };
}

const location = (): string => `${window.location.pathname}\n${window.location.search}`;

export function useRoute(): Route {
  const [pathname = '/', search = ''] = useSyncExternalStore(subscribe, location).split('\n');
  return routeOf(pathname, search);
}
