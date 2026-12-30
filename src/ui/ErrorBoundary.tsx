import { Component, useState, type ReactElement, type ReactNode } from 'react';
import { ui } from './strings.ts';

const C = ui.crash;

interface Props {
  readonly children: ReactNode;
  /** Offers the open schematic as a file; absent where there is no schematic of the user's own. */
  readonly onSaveFile?: () => Promise<void>;
}

/**
 * Shown instead of an empty page when drawing fails (ADR-049, docs/DECISIONS.md). React catches
 * errors of rendering and effects here, not those of event handlers and promises.
 */
export class ErrorBoundary extends Component<Props, { error: unknown; failed: boolean }> {
  override state = { error: undefined as unknown, failed: false };

  static getDerivedStateFromError(error: unknown): { error: unknown; failed: boolean } {
    return { error, failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <CrashScreen error={this.state.error} onSaveFile={this.props.onSaveFile} />;
  }
}

function CrashScreen({
  error,
  onSaveFile,
}: {
  error: unknown;
  onSaveFile: Props['onSaveFile'];
}): ReactElement {
  const [fileError, setFileError] = useState<string>();
  const saveFile = async (save: () => Promise<void>) => {
    setFileError(undefined);
    try {
      await save();
    } catch (e) {
      setFileError(`${C.fileError}: ${String(e)}`);
    }
  };
  return (
    <main className="crash" role="alert" data-testid="crash">
      <h1>{C.title}</h1>
      <p>{onSaveFile ? C.textWithFile : C.text}</p>
      <div className="buttons">
        {onSaveFile && (
          <button
            className="btn"
            onClick={() => void saveFile(onSaveFile)}
            data-testid="crash-file"
          >
            {C.file}
          </button>
        )}
        {/* Whole page loads, not a reset of the boundary: the page behind it still holds the
            schematic as it was opened, and drawing from that would bring back an old version. */}
        <button
          className="btn btn-primary"
          onClick={() => window.location.reload()}
          data-testid="crash-reload"
        >
          {C.reload}
        </button>
        <a className="btn" href="/" data-testid="crash-home">
          {C.home}
        </a>
      </div>
      {fileError && <p className="error">{fileError}</p>}
      <p className="hint">
        {C.details}: {String(error)}
      </p>
    </main>
  );
}
