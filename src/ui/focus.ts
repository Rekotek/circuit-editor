import { useEffect, useState } from 'react';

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
export function useFocusReturn(): void {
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
