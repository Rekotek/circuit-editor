import { useId, useState, type ReactElement, type ReactNode } from 'react';
import { ui } from '../strings.ts';

/**
 * A field with a «?» that shows its explanation under it. A press, not a hover: there is no
 * hover on an iPad.
 */
export function WithHelp({
  text,
  about,
  testId,
  children,
}: {
  text: string;
  /** What is explained: the name of the button for a screen reader. */
  about: string;
  testId: string;
  children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <div className="with-help">
        {children}
        <button
          type="button"
          className="help"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-label={ui.editor.help(about)}
          title={ui.editor.help(about)}
          onClick={() => setOpen(!open)}
          data-testid={testId}
        >
          ?
        </button>
      </div>
      {open && (
        <p className="hint" id={id}>
          {text}
        </p>
      )}
    </>
  );
}
