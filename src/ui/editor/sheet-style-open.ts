// Whether «Оформление» of the sheet panel is open (ADR-050). Kept per browser in localStorage,
// like the sections of the palette (ADR-030); folded until the user opens it.

export const SHEET_STYLE_KEY = 'ecde.sheet.style';

export function parseSheetStyleOpen(raw: string | null): boolean {
  return raw === 'open';
}

/** Storage may be missing or refuse (private mode): the panel still works, it only forgets. */
export function loadSheetStyleOpen(): boolean {
  try {
    return parseSheetStyleOpen(localStorage.getItem(SHEET_STYLE_KEY));
  } catch {
    return false;
  }
}

export function saveSheetStyleOpen(open: boolean): void {
  try {
    localStorage.setItem(SHEET_STYLE_KEY, open ? 'open' : 'folded');
  } catch {
    // Not saved: the choice lasts until the panel is shown again.
  }
}
