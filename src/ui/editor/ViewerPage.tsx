import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { SceneSvg } from '../../render-svg/index.ts';
import { documentScene, type FontSet } from '../../scene/index.ts';
import { ApiError, isUnreachable, type ReadableDoc } from '../../storage/api.ts';
import { loadFonts } from '../fonts.ts';
import { errorMessage } from '../library/errors.ts';
import { Menu, MenuItem, MenuSeparator } from '../Menu.tsx';
import { docPath, navigate } from '../router.ts';
import { api, newId } from '../services.ts';
import { ui } from '../strings.ts';
import { loadCutMark } from './cut-mark.ts';
import { download, exportPdf, pdfFileName, type ExportMode } from './export.ts';

const V = ui.viewer;

type Loaded =
  | { readonly kind: 'ready'; readonly fonts: FontSet; readonly stored: ReadableDoc }
  | { readonly kind: 'error'; readonly message: string };

/**
 * Another user's schematic, read only (ADR-042, docs/DECISIONS.md): the card as it prints, the PDF,
 * and a copy into the user's own schematics. It is read from the server each time and never
 * enters the cache, so nothing here can be saved over the owner's version.
 */
export function ViewerPage({ id }: { id: string }): ReactElement {
  const [loaded, setLoaded] = useState<Loaded>();
  useEffect(() => {
    let live = true;
    Promise.all([loadFonts(), api.readDocument(id)]).then(
      ([fonts, stored]) => {
        if (!live) return;
        // The user's own schematic opens in the editor.
        if (stored.owner === null) navigate(docPath(id), { replace: true });
        else setLoaded({ kind: 'ready', fonts, stored });
      },
      (e: unknown) => {
        if (!live) return;
        const message =
          e instanceof ApiError && e.status === 404
            ? V.notFound
            : isUnreachable(e)
              ? V.offline
              : errorMessage(e);
        setLoaded({ kind: 'error', message });
      },
    );
    return () => {
      live = false;
    };
  }, [id]);
  if (!loaded) return <p className="loading">{V.loading}</p>;
  if (loaded.kind === 'error') {
    return (
      <div className="loading" data-testid="viewer-unavailable">
        <p className="error" role="alert">
          {loaded.message}
        </p>
        <BackToShared />
      </div>
    );
  }
  return <Viewer id={id} fonts={loaded.fonts} stored={loaded.stored} />;
}

function BackToShared(): ReactElement {
  return (
    <a
      href="/shared"
      onClick={(e) => {
        e.preventDefault();
        navigate('/shared');
      }}
      data-testid="to-shared"
    >
      ‹ {V.back}
    </a>
  );
}

function Viewer({
  id,
  fonts,
  stored,
}: {
  id: string;
  fonts: FontSet;
  stored: ReadableDoc;
}): ReactElement {
  const { doc, owner } = stored;
  const [student, setStudent] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  const scene = useMemo(() => documentScene(doc, fonts, { student }), [doc, fonts, student]);
  const pxPerMm = Math.max(1, Math.min((width - 48) / (scene.width / 100), 6));
  const twoUpAllowed = doc.page.format === 'A5';

  const copy = async () => {
    setBusy(V.copying);
    setError(undefined);
    try {
      const meta = await api.duplicateDocument(id, newId(), ui.library.copyOf(doc.title));
      navigate(docPath(meta.id));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(undefined);
    }
  };

  const exportAs = async (mode: ExportMode) => {
    setBusy(ui.editor.pdfBusy);
    setError(undefined);
    try {
      const opts = { mode, student, cutMark: loadCutMark() };
      download(await exportPdf(doc, fonts, opts), pdfFileName(doc, opts));
    } catch (e) {
      setError(`${ui.editor.pdfError}: ${String(e)}`);
    }
    setBusy(undefined);
  };

  return (
    <div className="viewer" data-testid="viewer">
      <header className="topbar">
        <BackToShared />
        <span className="vsep" />
        <strong className="doc-title" title={doc.title} data-testid="doc-title">
          {doc.title}
        </strong>
        <span className="muted" data-testid="viewer-owner">
          {owner ? V.owner(owner.displayName) : ''}
        </span>
        <span className="badge" data-testid="viewer-read-only">
          {V.readOnly}
        </span>
        <span className="messages">
          {busy && <span>{busy}</span>}
          {error && (
            <span className="error" role="alert" data-testid="viewer-error">
              {error}
            </span>
          )}
        </span>
        <button
          className="btn btn-primary"
          onClick={() => void copy()}
          disabled={busy !== undefined}
          title={V.copyHint}
          data-testid="viewer-copy"
        >
          {V.copy}
        </button>
        <Menu label={`${ui.editor.download} ▾`} testId="export-menu">
          <MenuItem
            onSelect={() => void exportAs('single')}
            disabled={busy !== undefined}
            hint={ui.editor.exportSingleHint}
            testId="export-single"
          >
            {ui.editor.exportSingle}
          </MenuItem>
          <MenuItem
            onSelect={() => void exportAs('two-up')}
            disabled={busy !== undefined || !twoUpAllowed}
            hint={twoUpAllowed ? ui.editor.exportTwoUpHint : ui.editor.twoUpOnlyA5}
            testId="export-two-up"
          >
            {ui.editor.exportTwoUp}
          </MenuItem>
          <MenuSeparator />
          <label className="check">
            <input
              type="checkbox"
              role="menuitemcheckbox"
              checked={student}
              onChange={(e) => setStudent(e.target.checked)}
              data-testid="student"
            />
            <span>
              {ui.editor.student}
              <small>{ui.editor.studentHint}</small>
            </span>
          </label>
        </Menu>
      </header>
      <main className="viewer-sheet" ref={host}>
        <div className="sheet">
          <SceneSvg
            scene={scene}
            fonts={fonts}
            textMode="outline"
            pxPerMm={pxPerMm}
            testId="viewer-svg"
          />
        </div>
      </main>
    </div>
  );
}
