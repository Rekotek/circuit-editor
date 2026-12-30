import { Component, type ReactElement, type ReactNode } from 'react';
import { ui } from './strings.ts';

const C = ui.crash;

interface Props {
  readonly children: ReactNode;
  /** The ways out of a crashed editor. Other pages have nothing to lose: they load again. */
  readonly editor?: {
    readonly saveFile: () => void;
    readonly reopen: () => void;
    readonly leave: () => void;
  };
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
    return <CrashScreen error={this.state.error} editor={this.props.editor} />;
  }
}

/**
 * "Open again" loads the page and does not reset the boundary: the page behind it still holds
 * the schematic as it was opened, and drawing from that would bring back an old version.
 */
function CrashScreen({ error, editor }: { error: unknown; editor: Props['editor'] }): ReactElement {
  return (
    <main className="crash" role="alert" data-testid="crash">
      <h1>{C.title}</h1>
      <p>{editor ? C.textWithFile : C.text}</p>
      <div className="buttons">
        {editor && (
          <button className="btn" onClick={editor.saveFile} data-testid="crash-file">
            {C.file}
          </button>
        )}
        <button
          className="btn btn-primary"
          onClick={editor?.reopen ?? (() => window.location.reload())}
          data-testid="crash-reload"
        >
          {C.reload}
        </button>
        <a
          className="btn"
          href="/"
          onClick={(e) => {
            if (!editor) return;
            e.preventDefault();
            editor.leave();
          }}
          data-testid="crash-home"
        >
          {C.home}
        </a>
      </div>
      <p className="hint">
        {C.details}: {String(error)}
      </p>
    </main>
  );
}
