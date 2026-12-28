// The «Чужой компьютер» choice of the login form (ADR-047). Kept per browser in localStorage,
// not with the account: on the club computer it stays on for everybody who signs in there, and
// signing out does not forget it.

export const SHARED_COMPUTER_KEY = 'ecde:shared-computer';

/** The stored choice; off when nothing is stored or the value is unreadable. */
export function parseSharedComputer(raw: string | null): boolean {
  return raw === 'on';
}

export function serializeSharedComputer(on: boolean): string {
  return on ? 'on' : 'off';
}

/** Storage may be missing or refuse (private mode): off, as by default. */
export function loadSharedComputer(): boolean {
  try {
    return parseSharedComputer(localStorage.getItem(SHARED_COMPUTER_KEY));
  } catch {
    return false;
  }
}

export function saveSharedComputer(on: boolean): void {
  try {
    localStorage.setItem(SHARED_COMPUTER_KEY, serializeSharedComputer(on));
  } catch {
    // Not saved: the choice lasts until the page is reloaded.
  }
}
