import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * Gives the focus back to the element that had it when the dialog opened (a menu button,
 * the «Предпросмотр» button), once the dialog closes. Without it the focus falls to the page
 * and the keyboard starts from the top.
 *
 * The opener is read during the first render: by the first effect an `autoFocus` field
 * inside the dialog has the focus already. The focus moves back only if it fell to the page —
 * StrictMode's trial unmount happens while the dialog's field still holds it — and only to
 * an opener still on the page (a deleted row's menu is gone).
 */
function useFocusReturn(): void {
  const [opener] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      const now = document.activeElement;
      const fell = now === null || now === document.body;
      if (fell && opener instanceof HTMLElement && opener.isConnected) opener.focus();
    },
    [opener],
  );
}

/**
 * A modal window: put the ref on its `.dialog-backdrop`. While the window is open everything
 * else on the page is `inert` — Tab, clicks and a screen reader do not reach it — a window
 * under this one included. Then the focus goes back (`useFocusReturn`).
 *
 * A layout effect: its cleanup runs before the focus is given back, and an inert opener
 * would refuse it.
 */
export function useModal(): RefObject<HTMLDivElement | null> {
  const backdrop = useRef<HTMLDivElement>(null);
  useFocusReturn();
  useLayoutEffect(() => {
    const off: HTMLElement[] = [];
    let el: HTMLElement | null = backdrop.current;
    while (el && el !== document.body) {
      for (const other of el.parentElement?.children ?? []) {
        // What a lower window has switched off already is that window's to switch on.
        if (other === el || !(other instanceof HTMLElement) || other.inert) continue;
        other.inert = true;
        off.push(other);
      }
      el = el.parentElement;
    }
    return () => {
      for (const other of off) other.inert = false;
    };
  }, []);
  return backdrop;
}
