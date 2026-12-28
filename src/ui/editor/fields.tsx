import { useState, type ReactElement } from 'react';
import { isEnter } from '../../editor/keys.ts';

/**
 * A text field bound to a committed document value: it commits on Enter or when it loses focus,
 * and shows the document's value again when that changes under it (undo) or the commit is
 * refused. `onPreview` shows each keystroke on the sheet at once; null drops the preview.
 */
export function TextField({
  value,
  onCommit,
  onPreview,
  testId,
  invalid,
  multiline,
  placeholder,
  maxLength,
}: {
  value: string;
  /** Return false when the value was refused: the field goes back to the document's value. */
  onCommit: (text: string) => boolean;
  onPreview?: (text: string | null) => void;
  testId?: string;
  invalid?: boolean;
  multiline?: boolean;
  placeholder?: string;
  /** The longest text the field takes (a single line only). */
  maxLength?: number;
}): ReactElement {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(value);
  }
  const commit = () => {
    if (text !== value && !onCommit(text)) setText(value);
    onPreview?.(null);
  };
  const change = (t: string) => {
    setText(t);
    onPreview?.(t);
  };
  if (multiline) {
    return (
      <textarea
        value={text}
        onChange={(e) => change(e.target.value)}
        onBlur={commit}
        data-testid={testId}
        placeholder={placeholder}
      />
    );
  }
  return (
    <input
      value={text}
      onChange={(e) => change(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => isEnter(e.code) && commit()}
      aria-invalid={invalid}
      data-testid={testId}
      placeholder={placeholder}
      maxLength={maxLength}
    />
  );
}

/**
 * A length in mm shown with a fixed number of decimals, stored in hundredths of a mm. Each valid
 * value typed or stepped is previewed on the sheet; an unfinished one keeps the last valid preview.
 */
export function MmField({
  value,
  min,
  max,
  step,
  digits = 1,
  onCommit,
  onPreview,
  testId,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  digits?: number;
  onCommit: (hmm: number) => void;
  onPreview?: (hmm: number | null) => void;
  testId?: string;
}): ReactElement {
  const format = (v: number) => (v / 100).toFixed(digits);
  const [text, setText] = useState(format(value));
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    // The document changed under the field (undo): show its value.
    setShown(value);
    setText(format(value));
  }
  const parse = (s: string): number | null => {
    const t = s.trim().replace(',', '.');
    const v = Math.round(Number(t) * 100);
    return t !== '' && v >= min && v <= max ? v : null;
  };
  const commit = () => {
    const v = parse(text);
    // Empty or out of range: the field goes back to the document's value, no command.
    if (v !== null && v !== value) onCommit(v);
    else setText(format(value));
    onPreview?.(null);
  };
  const change = (s: string) => {
    setText(s);
    const v = parse(s);
    if (v !== null) onPreview?.(v);
  };
  return (
    <input
      type="number"
      step={step / 100}
      min={min / 100}
      max={max / 100}
      value={text}
      onChange={(e) => change(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => isEnter(e.code) && commit()}
      data-testid={testId}
    />
  );
}
