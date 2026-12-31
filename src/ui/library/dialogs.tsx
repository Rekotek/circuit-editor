import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { isEnter } from '../../editor/keys.ts';
import { useModal } from '../focus.ts';
import { ui } from '../strings.ts';

/** A modal box: a click outside or Esc closes it. */
export function Dialog({
  title,
  onClose,
  testId,
  children,
}: {
  title: string;
  onClose: () => void;
  testId: string;
  children: ReactNode;
}): ReactElement {
  const backdrop = useModal();
  // Esc closes the dialog wherever the focus is: a button that has just been disabled drops it
  // to the page, outside the dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div ref={backdrop} className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog library-dialog"
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        data-testid={testId}
      >
        <strong>{title}</strong>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  text,
  confirm,
  onConfirm,
  onCancel,
  danger = false,
}: {
  title: string;
  text: string;
  confirm: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** The action removes something: the button is red. */
  danger?: boolean;
}): ReactElement {
  return (
    <Dialog title={title} onClose={onCancel} testId="confirm-dialog">
      <p>{text}</p>
      <div className="buttons">
        <button onClick={onCancel} autoFocus data-testid="confirm-cancel">
          {ui.editor.cancel}
        </button>
        <button
          className={danger ? 'btn-danger' : 'btn-primary'}
          onClick={onConfirm}
          data-testid="confirm-ok"
        >
          {confirm}
        </button>
      </div>
    </Dialog>
  );
}

/** One line of text. `onSubmit` returns an error message to keep the dialog open. */
export function PromptDialog({
  title,
  label,
  initial,
  maxLength,
  submit,
  onSubmit,
  onCancel,
}: {
  title: string;
  label: string;
  initial: string;
  /** The longest text the field takes. */
  maxLength?: number;
  submit: string;
  onSubmit: (text: string) => Promise<string | undefined>;
  onCancel: () => void;
}): ReactElement {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError(await onSubmit(text));
    setBusy(false);
  };
  return (
    <Dialog title={title} onClose={onCancel} testId="prompt-dialog">
      <label className="field">
        {label}
        <input
          value={text}
          maxLength={maxLength}
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => isEnter(e.code) && void go()}
          aria-invalid={error !== undefined}
          data-testid="prompt-input"
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="buttons">
        <button onClick={onCancel}>{ui.editor.cancel}</button>
        <button
          className="btn-primary"
          onClick={() => void go()}
          disabled={busy}
          data-testid="prompt-ok"
        >
          {submit}
        </button>
      </div>
    </Dialog>
  );
}
