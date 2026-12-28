import type { DocMeta, Theme } from '../../storage/contract.ts';

/** «Мои схемы»: search, theme filter and sorting (SPEC §2.1). Pure: the page keeps the state. */

export type SortKey = 'updated' | 'title';

/** Theme filter: every document, only those without a theme, or one theme by id. */
export type ThemeFilter = { kind: 'all' } | { kind: 'none' } | { kind: 'theme'; id: string };

export interface ListQuery {
  readonly q: string;
  readonly theme: ThemeFilter;
  readonly sort: SortKey;
}

export const DEFAULT_QUERY: ListQuery = { q: '', theme: { kind: 'all' }, sort: 'updated' };

/** Case-insensitive for Cyrillic and Latvian letters alike; diacritics stay significant. */
const fold = (s: string): string => s.normalize('NFC').toLowerCase();

/**
 * Titles in alphabetical order for both alphabets: the Latvian tailoring puts č, ģ, ķ, ļ, ņ, š, ž
 * after their base letters, Cyrillic follows the Unicode default, which is the Russian alphabet.
 * Numbers compare as numbers («Схема 2» before «Схема 10»).
 */
const collator = new Intl.Collator('lv', { numeric: true });

export function filterDocs(
  docs: readonly DocMeta[],
  themes: readonly Theme[],
  query: Pick<ListQuery, 'q' | 'theme'>,
): DocMeta[] {
  const names = new Map(themes.map((t) => [t.id, t.name]));
  const needle = fold(query.q.trim());
  // A theme that no longer exists (an old link) filters nothing.
  const theme =
    query.theme.kind === 'theme' && !names.has(query.theme.id) ? DEFAULT_QUERY.theme : query.theme;
  return docs.filter((d) => {
    // A document whose theme is gone is shown as "no theme".
    const themeId = d.themeId !== null && names.has(d.themeId) ? d.themeId : null;
    if (theme.kind === 'none' && themeId !== null) return false;
    if (theme.kind === 'theme' && themeId !== theme.id) return false;
    if (needle === '') return true;
    const haystack = [d.title, d.subtitle, themeId === null ? '' : (names.get(themeId) ?? '')];
    return haystack.some((s) => fold(s).includes(needle));
  });
}

export interface ThemeCounts {
  readonly all: number;
  readonly none: number;
  readonly byTheme: ReadonlyMap<string, number>;
}

/** Documents per theme for the theme list; the search does not change them. */
export function themeCounts(docs: readonly DocMeta[], themes: readonly Theme[]): ThemeCounts {
  const byTheme = new Map(themes.map((t) => [t.id, 0]));
  let none = 0;
  for (const d of docs) {
    const n = d.themeId === null ? undefined : byTheme.get(d.themeId);
    // A document whose theme is gone counts as "no theme", as `filterDocs` shows it.
    if (n === undefined || d.themeId === null) none++;
    else byTheme.set(d.themeId, n + 1);
  }
  return { all: docs.length, none, byTheme };
}

export function sortDocs(docs: readonly DocMeta[], sort: SortKey): DocMeta[] {
  const byDate = (a: DocMeta, b: DocMeta) =>
    a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
  const byTitle = (a: DocMeta, b: DocMeta) => collator.compare(a.title, b.title);
  return [...docs].sort(
    sort === 'title'
      ? (a, b) => byTitle(a, b) || byDate(a, b)
      : (a, b) => byDate(a, b) || byTitle(a, b),
  );
}

// --- the query in the address: /?q=…&theme=…&sort=… ---

const NO_THEME = '-';

export function queryFromSearch(search: string): ListQuery {
  const p = new URLSearchParams(search);
  const theme = p.get('theme');
  return {
    q: p.get('q') ?? '',
    theme:
      theme === null || theme === ''
        ? { kind: 'all' }
        : theme === NO_THEME
          ? { kind: 'none' }
          : { kind: 'theme', id: theme },
    sort: p.get('sort') === 'title' ? 'title' : 'updated',
  };
}

/** '' for the default query, otherwise '?…'. */
export function searchFromQuery(query: ListQuery): string {
  const p = new URLSearchParams();
  if (query.q !== '') p.set('q', query.q);
  if (query.theme.kind === 'none') p.set('theme', NO_THEME);
  if (query.theme.kind === 'theme') p.set('theme', query.theme.id);
  if (query.sort !== 'updated') p.set('sort', query.sort);
  const s = p.toString();
  return s === '' ? '' : `?${s}`;
}
