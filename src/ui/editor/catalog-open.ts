// Which catalog sections are open in the palette (ADR-030). One set for all documents, kept in
// localStorage: the palette opens the way the user left it.
import { OPEN_BY_DEFAULT, SECTIONS, type SectionId } from '../../catalog/index.ts';

export const OPEN_SECTIONS_KEY = 'ecde.catalog.open';

const KNOWN = new Set<string>(SECTIONS.map((s) => s.id));
const isSectionId = (v: unknown): v is SectionId => typeof v === 'string' && KNOWN.has(v);

/** The stored set; the default when nothing is stored or the value is unreadable. */
export function parseOpenSections(raw: string | null): ReadonlySet<SectionId> {
  if (raw === null) return new Set(OPEN_BY_DEFAULT);
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) return new Set(v.filter(isSectionId));
  } catch {
    // Unreadable: fall back to the default below.
  }
  return new Set(OPEN_BY_DEFAULT);
}

/** In palette order, so the stored value does not depend on the order of clicks. */
export function serializeOpenSections(open: ReadonlySet<SectionId>): string {
  return JSON.stringify(SECTIONS.map((s) => s.id).filter((id) => open.has(id)));
}

export function toggleSection(open: ReadonlySet<SectionId>, id: SectionId): ReadonlySet<SectionId> {
  const next = new Set(open);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Storage may be missing or refuse (private mode): the palette still works, it only forgets. */
export function loadOpenSections(): ReadonlySet<SectionId> {
  try {
    return parseOpenSections(localStorage.getItem(OPEN_SECTIONS_KEY));
  } catch {
    return new Set(OPEN_BY_DEFAULT);
  }
}

export function saveOpenSections(open: ReadonlySet<SectionId>): void {
  try {
    localStorage.setItem(OPEN_SECTIONS_KEY, serializeOpenSections(open));
  } catch {
    // Not saved: the choice lasts until the page is reloaded.
  }
}
