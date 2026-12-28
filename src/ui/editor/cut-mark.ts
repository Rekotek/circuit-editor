// Whether the "two copies of A5 on A4" sheet gets its cut mark (ADR-036). Kept per browser in
// localStorage, not in the document: the author cuts by the mark at home and with a guillotine
// at work, on different computers.

export const CUT_MARK_KEY = 'ecde.print.cutMark';

/** The stored choice; on (as before ADR-036) when nothing is stored or the value is unreadable. */
export function parseCutMark(raw: string | null): boolean {
  return raw !== 'off';
}

export function serializeCutMark(on: boolean): string {
  return on ? 'on' : 'off';
}

/** Storage may be missing or refuse (private mode): the mark is on, as by default. */
export function loadCutMark(): boolean {
  try {
    return parseCutMark(localStorage.getItem(CUT_MARK_KEY));
  } catch {
    return true;
  }
}

export function saveCutMark(on: boolean): void {
  try {
    localStorage.setItem(CUT_MARK_KEY, serializeCutMark(on));
  } catch {
    // Not saved: the choice lasts until the page is reloaded.
  }
}
