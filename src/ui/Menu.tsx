import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';
import { menuSide } from './menu-side.ts';

/** Closes the menu that is open now: opening another one closes it first. */
let closeOpen: (() => void) | null = null;

/**
 * Closes the menu and puts the focus on its button: a dialog the item opens gives the focus
 * back there when it closes (`useFocusReturn`).
 */
const MenuContext = createContext<() => void>(() => {});

const ITEM = '[role^="menuitem"]:not(:disabled)';

/** Gap between the button and the list, px. */
const GAP = 4;

/**
 * A button with a dropdown list. Esc, a click outside or choosing an item closes it;
 * ArrowDown and ArrowUp move between the items.
 *
 * The list is placed by the button's position on the screen, so a panel that scrolls or cuts
 * its content does not cut it. It does not follow the button: a scroll or a resize closes it.
 */
export function Menu({
  label,
  testId,
  buttonClass = 'plain',
  align = 'end',
  title,
  disabled,
  className,
  small = false,
  children,
}: {
  label: ReactNode;
  testId: string;
  buttonClass?: 'primary' | 'quiet' | 'plain';
  align?: 'start' | 'end';
  title?: string;
  disabled?: boolean;
  /** A class of the menu's own box: the place for a caller's position and visibility rules. */
  className?: string;
  /** A small button: in a row of a list. */
  small?: boolean;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>();
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const close = useCallback((focusButton: boolean) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const mine = () => close(false);
    if (closeOpen) closeOpen();
    closeOpen = mine;

    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      }
      if (e.code !== 'ArrowDown' && e.code !== 'ArrowUp') {
        // The editor's keys do not act behind an open menu; the keys' own actions
        // (Enter on an item, Space on the checkbox, Tab) still happen.
        e.stopPropagation();
        return;
      }
      // Arrows belong to the menu only while the focus is in it: elsewhere they move parts.
      if (!root.current?.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      const items = [...(list.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])];
      if (items.length === 0) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next =
        e.code === 'ArrowDown' ? (at + 1) % items.length : at <= 0 ? items.length - 1 : at - 1;
      items[next]?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false);
    };
    const onMove = () => close(false);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      if (closeOpen === mine) closeOpen = null;
    };
  }, [open, close]);

  useLayoutEffect(() => {
    if (!open || !button.current || !list.current) return;
    const rect = button.current.getBoundingClientRect();
    const to = menuSide(rect, list.current.offsetHeight, window.innerHeight);
    setPlace({
      position: 'fixed',
      ...(to === 'down'
        ? { top: rect.bottom + GAP }
        : { bottom: window.innerHeight - rect.top + GAP }),
      ...(align === 'start'
        ? { left: rect.left }
        : { right: document.documentElement.clientWidth - rect.right }),
    });
  }, [open, align]);

  return (
    <span
      className={className ? `menu-root ${className}` : 'menu-root'}
      ref={root}
      onBlur={(e) => {
        // The focus went to another element outside (Tab): close. A click that drops the focus
        // to nothing (Safari) has no related target and does not close it.
        const to = e.relatedTarget;
        if (open && to !== null && !root.current?.contains(to)) close(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className={`btn btn-${buttonClass}${small ? ' btn-small' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
        aria-label={title}
        disabled={disabled}
        onClick={() => {
          if (open) return close(false);
          // Safari does not focus a clicked button: the arrows need the focus inside the menu.
          button.current?.focus();
          setOpen(true);
        }}
        data-testid={testId}
      >
        {label}
      </button>
      {open && (
        <div
          ref={list}
          role="menu"
          className="menu"
          // Hidden until measured: the first frame has no place yet.
          style={place ?? { position: 'fixed', visibility: 'hidden' }}
        >
          <MenuContext.Provider value={() => close(true)}>{children}</MenuContext.Provider>
        </div>
      )}
    </span>
  );
}

/** One action. `checked` makes it a choice of several, marked with a tick. */
export function MenuItem({
  onSelect,
  testId,
  disabled,
  danger,
  hint,
  checked,
  title,
  children,
  ...data
}: {
  onSelect: () => void;
  testId?: string;
  disabled?: boolean;
  danger?: boolean;
  hint?: string;
  checked?: boolean;
  title?: string;
  children: ReactNode;
  [key: `data-${string}`]: string;
}): ReactElement {
  const close = useContext(MenuContext);
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      className={`menu-item${danger ? ' danger' : ''}`}
      disabled={disabled}
      title={title}
      onClick={() => {
        close();
        onSelect();
      }}
      data-testid={testId}
      {...data}
    >
      {checked !== undefined && <span className="tick">{checked ? '✓' : ''}</span>}
      <span className="menu-text">
        {children}
        {hint && <small>{hint}</small>}
      </span>
    </button>
  );
}

export function MenuSeparator(): ReactElement {
  return <div className="menu-separator" role="separator" />;
}

/** A caption of a group of items; not an item itself. */
export function MenuLabel({ children }: { children: ReactNode }): ReactElement {
  return <div className="menu-label">{children}</div>;
}
