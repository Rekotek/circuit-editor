import type { SymbolDef } from '../model/symbol.ts';
import {
  isElementSet,
  SECTIONS,
  symbolsOf,
  type CatalogSection,
  type ElementSet,
} from './index.ts';

/** Case-insensitive for Cyrillic and Latvian letters alike; diacritics stay significant. */
const fold = (s: string): string => s.normalize('NFC').toLowerCase();

/**
 * Everything a part can be found by (SPEC §2.2): Russian and Latvian name, synonyms, marking,
 * designator prefix, id, and for ICs the pin names — the drawn ones and the other makers' ones.
 */
function haystack(sym: SymbolDef): string[] {
  const pins = sym.pins.flatMap((p) => [
    // One-character names («1», «+», «A») would match almost any query.
    ...(p.name.replaceAll('~', '').length > 1 ? [p.name.replaceAll('~', '')] : []),
    ...p.alt.map((a) => a.replaceAll('~', '')),
  ]);
  return [
    sym.name.ru,
    sym.name.lv,
    ...sym.synonyms,
    sym.defaultValue ?? '',
    sym.prefix ?? '',
    sym.id,
    ...pins,
  ].map(fold);
}

const fields = new WeakMap<SymbolDef, string[]>();

/** Every word of the query must be found in some field of the part; an empty query matches. */
export function matchesSymbol(sym: SymbolDef, query: string): boolean {
  // The bar mark of an inverted name is not part of the name: «~OE» finds OE.
  const words = fold(query).replaceAll('~', '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  let hay = fields.get(sym);
  if (!hay) fields.set(sym, (hay = haystack(sym)));
  return words.every((w) => hay.some((f) => f.includes(w)));
}

/** A set of elements is found by its names and synonyms (ADR-041). */
function matchesSet(set: ElementSet, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hay = [set.name.ru, set.name.lv, ...set.synonyms].map(fold);
  return words.every((w) => hay.some((f) => f.includes(w)));
}

/** The catalog sections with the rows that match; sections left empty are dropped. */
export function searchSections(
  query: string,
  sections: readonly CatalogSection[] = SECTIONS,
): CatalogSection[] {
  return sections
    .map((s) => {
      const entries = s.entries.filter((e) =>
        isElementSet(e) ? matchesSet(e, query) : matchesSymbol(e, query),
      );
      return { id: s.id, entries, symbols: symbolsOf(entries) };
    })
    .filter((s) => s.entries.length > 0);
}

export function searchCatalog(query: string): SymbolDef[] {
  return searchSections(query).flatMap((s) => s.symbols);
}
