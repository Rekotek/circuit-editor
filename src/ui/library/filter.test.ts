import { describe, expect, it } from 'vitest';
import type { DocMeta, Theme } from '../../storage/contract.ts';
import {
  DEFAULT_QUERY,
  filterDocs,
  queryFromSearch,
  searchFromQuery,
  sortDocs,
  themeCounts,
  type ListQuery,
} from './filter.ts';

const themes: Theme[] = [
  { id: 't-timers', name: 'Таймеры', sort: 1 },
  { id: 't-diodes', name: 'Diodes un ķēdes', sort: 2 },
];

let day = 0;
const meta = (title: string, more: Partial<DocMeta> = {}): DocMeta => ({
  id: title,
  title,
  subtitle: '',
  themeId: null,
  sheetFormat: 'A5',
  orientation: 'landscape',
  lang: 'ru',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: `2026-11-${String(++day).padStart(2, '0')}T00:00:00.000Z`,
  revision: 1,
  visibility: 'private',
  ...more,
});

const docs: DocMeta[] = [
  meta('Мигалка на NE555', { themeId: 't-timers', subtitle: 'Занятие 7' }),
  meta('Ķēde ar diodi', { themeId: 't-diodes', lang: 'lv' }),
  meta('Šalle un zebra', { subtitle: 'Gaismas diode' }),
  meta('Сирена', { themeId: 'theme-that-was-deleted' }),
];

const find = (q: string, theme: ListQuery['theme'] = { kind: 'all' }) =>
  filterDocs(docs, themes, { q, theme }).map((d) => d.title);

describe('«Мои схемы»: search and theme filter (ACCEPTANCE stage 3)', () => {
  it('finds without regard to case, in Cyrillic and with Latvian letters', () => {
    expect(find('МИГАЛКА')).toEqual(['Мигалка на NE555']);
    expect(find('ne555')).toEqual(['Мигалка на NE555']);
    expect(find('ķēde')).toEqual(['Ķēde ar diodi']);
    expect(find('ĶĒDE AR')).toEqual(['Ķēde ar diodi']);
    expect(find('šalle')).toEqual(['Šalle un zebra']);
    // Diacritics are significant: «salle» is another word.
    expect(find('salle')).toEqual([]);
  });

  it('a letter typed as base + combining mark finds the precomposed one', () => {
    expect(find('ķēde')).toEqual(['Ķēde ar diodi']);
  });

  it('searches the subtitle and the name of the theme', () => {
    expect(find('занятие 7')).toEqual(['Мигалка на NE555']);
    expect(find('таймер')).toEqual(['Мигалка на NE555']);
    expect(find('diode')).toEqual(['Ķēde ar diodi', 'Šalle un zebra']);
  });

  it('an empty search, or one of spaces only, shows everything', () => {
    expect(find('')).toHaveLength(4);
    expect(find('   ')).toHaveLength(4);
    expect(find('нет такой')).toEqual([]);
  });

  it('the theme filter combines with the search', () => {
    expect(find('', { kind: 'theme', id: 't-timers' })).toEqual(['Мигалка на NE555']);
    expect(find('diode', { kind: 'theme', id: 't-diodes' })).toEqual(['Ķēde ar diodi']);
    expect(find('мигалка', { kind: 'theme', id: 't-diodes' })).toEqual([]);
    expect(find('diode', { kind: 'none' })).toEqual(['Šalle un zebra']);
  });

  it('a document of a deleted theme counts as "no theme"; a filter by a gone theme shows all', () => {
    expect(find('', { kind: 'none' })).toEqual(['Šalle un zebra', 'Сирена']);
    expect(find('', { kind: 'theme', id: 'theme-that-was-deleted' })).toHaveLength(4);
  });
});

describe('«Мои схемы»: sorting', () => {
  const titles = (list: string[], sort: ListQuery['sort']) =>
    sortDocs(
      list.map((t) => meta(t)),
      sort,
    ).map((d) => d.title);

  it('by title in the Latvian alphabet: č after c, š after s', () => {
    expect(titles(['Zebra', 'Šalle', 'Sals', 'Čiekurs', 'Cits', 'Dārzs'], 'title')).toEqual([
      'Cits',
      'Čiekurs',
      'Dārzs',
      'Sals',
      'Šalle',
      'Zebra',
    ]);
  });

  it('by title in the Russian alphabet, without regard to case, numbers as numbers', () => {
    expect(titles(['Яблоко', 'ёлка', 'Арбуз', 'Жук', 'Ель'], 'title')).toEqual([
      'Арбуз',
      // «ё» is sorted as «е» (by code point it would land after «я»): е-л-к < е-л-ь.
      'ёлка',
      'Ель',
      'Жук',
      'Яблоко',
    ]);
    expect(titles(['Схема 10', 'Схема 2', 'схема 1'], 'title')).toEqual([
      'схема 1',
      'Схема 2',
      'Схема 10',
    ]);
  });

  it('by date: the latest change first (the default)', () => {
    expect(sortDocs(docs, 'updated').map((d) => d.title)).toEqual([
      'Сирена',
      'Šalle un zebra',
      'Ķēde ar diodi',
      'Мигалка на NE555',
    ]);
    expect(DEFAULT_QUERY.sort).toBe('updated');
  });

  it('does not change the given array', () => {
    const before = docs.map((d) => d.title);
    sortDocs(docs, 'title');
    expect(docs.map((d) => d.title)).toEqual(before);
  });
});

describe('the list query in the address', () => {
  it('round-trips, with Latvian letters and every kind of theme filter', () => {
    const queries: ListQuery[] = [
      DEFAULT_QUERY,
      { q: 'ķēde ar', theme: { kind: 'theme', id: 't-diodes' }, sort: 'title' },
      { q: 'a&b=c?', theme: { kind: 'none' }, sort: 'updated' },
    ];
    for (const q of queries) expect(queryFromSearch(searchFromQuery(q))).toEqual(q);
    expect(searchFromQuery(DEFAULT_QUERY)).toBe('');
  });

  it('an unknown sort falls back to the default', () => {
    expect(queryFromSearch('?sort=size&theme=')).toEqual(DEFAULT_QUERY);
  });
});

describe('themeCounts', () => {
  it('counts every theme, «no theme» and all; a document of a deleted theme has no theme', () => {
    const three: Theme[] = [...themes, { id: 't-empty', name: 'Пустая', sort: 3 }];
    const five = [...docs, meta('Таймер 2', { themeId: 't-timers' })];
    const counts = themeCounts(five, three);
    expect(counts.all).toBe(5);
    expect(counts.none).toBe(2);
    expect(counts.byTheme.get('t-timers')).toBe(2);
    expect(counts.byTheme.get('t-diodes')).toBe(1);
    expect(counts.byTheme.get('t-empty')).toBe(0);
  });
});
