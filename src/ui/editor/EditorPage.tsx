import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from 'react';
import { isEnter, isMacPlatform, isNudge, keyAction } from '../../editor/keys.ts';
import { EditorStore } from '../../editor/store.ts';
import {
  fitPage,
  setZoomPercent,
  toScreen,
  zoomAt,
  zoomPercent,
  type Viewport,
} from '../../editor/viewport.ts';
import type { CommandError } from '../../commands/commands.ts';
import { setTitle } from '../../commands/sheet.ts';
import type { Doc } from '../../model/document.ts';
import { pageSize } from '../../model/page.ts';
import type { FontSet } from '../../scene/index.ts';
import { ApiError, isUnreachable } from '../../storage/api.ts';
import { DocSession, type SaveStatus } from '../../storage/session.ts';
import type { Opened } from '../../storage/sync.ts';
import { docFile, safeFileName } from '../../storage/exchange.ts';
import { downloadJson } from '../download.ts';
import { ErrorBoundary } from '../ErrorBoundary.tsx';
import { docPath, navigate, viewPath } from '../router.ts';
import { api, cache, engine } from '../services.ts';
import { loadFonts } from '../fonts.ts';
import { refusalCode } from '../library/errors.ts';
import { ui } from '../strings.ts';
import { Canvas } from './Canvas.tsx';
import { CatalogPanel } from './CatalogPanel.tsx';
import { exportWarnings, hasWarnings, type ExportWarnings } from '../../editor/export-warnings.ts';
import { layoutDocument } from '../../scene/index.ts';
import { loadCutMark, saveCutMark } from './cut-mark.ts';
import { download, exportPdf, pdfFileName, type ExportMode } from './export.ts';
import { PreviewDialog } from './PreviewDialog.tsx';
import { PropertiesPanel } from './PropertiesPanel.tsx';
import { ShortcutsDialog } from './ShortcutsDialog.tsx';
import { useDocTheme } from './use-doc-theme.ts';
import { useEditor } from './use-editor.ts';
import './debug-hook.ts';
import { useModal } from '../focus.ts';
import { Menu, MenuItem, MenuSeparator } from '../Menu.tsx';

/** One step of the zoom buttons. */
const ZOOM_STEP = 1.25;

type Loaded =
  | { readonly kind: 'ready'; readonly fonts: FontSet; readonly opened: Opened }
  | { readonly kind: 'missing' }
  | { readonly kind: 'error'; readonly message: string };

/** A refused command: its message, and what it is about when the command says (ADR-031). */
function errorText(e: CommandError): string {
  const text = ui.editor.errors[e.code];
  return e.detail ? `${text}: ${e.detail}` : text;
}

function BackToLibrary(): ReactElement {
  return (
    <a
      href="/"
      onClick={(e) => {
        e.preventDefault();
        navigate('/');
      }}
      data-testid="to-library"
    >
      ‹ {ui.editor.library}
    </a>
  );
}

/** The viewport before the canvas has a size; the first size replaces it with the fitted one. */
const UNFITTED: Viewport = { scale: 0.04, ox: 0, oy: 0 };

/** Fonts and the document (server, or the cache without a connection), then the editor. */
export function EditorPage({ id }: { id: string }): ReactElement {
  const [loaded, setLoaded] = useState<Loaded>();
  const [attempt, setAttempt] = useState(0);
  const currentRef = useRef<Current>(null);
  useEffect(() => {
    let live = true;
    Promise.all([loadFonts(), engine.open(id)]).then(
      ([fonts, opened]) =>
        live && setLoaded(opened ? { kind: 'ready', fonts, opened } : { kind: 'missing' }),
      (e: unknown) => {
        if (!live) return;
        // Another user's schematic: it opens for reading only, never in the editor.
        if (e instanceof ApiError && e.code === 'read-only') {
          navigate(viewPath(id), { replace: true });
          return;
        }
        const message = isUnreachable(e)
          ? ui.editor.openOffline
          : `${ui.editor.openError}: ${String(e)}`;
        setLoaded({ kind: 'error', message });
      },
    );
    return () => {
      live = false;
    };
  }, [id, attempt]);
  /**
   * After a crash: read the schematic again, as on opening (`opened` is from before this visit's
   * changes). No page load: a browser without IndexedDB keeps unsent changes in its memory.
   */
  const reopen = async () => {
    // A conflict moves the editor on to a copy while `id` stays the original's.
    const openId = currentRef.current?.().id ?? id;
    const address = window.location.pathname;
    // What the crashed editor was sending comes first: it may still turn out to be a conflict.
    await engine.push(openId);
    if (window.location.pathname !== address) return;
    // A conflict or a refusal nobody saw is told by the list.
    if (engine.hasUnreported()) navigate('/');
    else if (openId !== id) navigate(docPath(openId), { replace: true });
    else {
      currentRef.current = null;
      setLoaded(undefined);
      setAttempt((n) => n + 1);
    }
  };
  if (!loaded) return <p className="loading">{ui.editor.loading}</p>;
  if (loaded.kind !== 'ready') {
    return (
      <div className="loading" data-testid="editor-unavailable">
        <p className="error" role="alert">
          {loaded.kind === 'missing' ? ui.editor.notFound : loaded.message}
        </p>
        <BackToLibrary />
      </div>
    );
  }
  const { fonts, opened } = loaded;
  return (
    <ErrorBoundary
      editor={{
        // Not the cache: a conflict found after the crash moves the entry to a copy.
        saveFile: () => saveAsFile(currentRef.current?.() ?? { id, doc: opened.doc }),
        reopen,
        leave: () => navigate('/'),
      }}
    >
      <Editor id={id} fonts={fonts} opened={opened} currentRef={currentRef} />
    </ErrorBoundary>
  );
}

/** The document an editor works on, readable after the editor itself has crashed. */
type Current = () => { readonly id: string; readonly doc: Doc };

function saveAsFile({ id, doc }: ReturnType<Current>): void {
  downloadJson(docFile(id, doc), `${safeFileName(doc.title)}.ecde.json`);
}

/** A conflict of revisions: the local version already lives as the copy `copy`. */
interface Conflict {
  /** The document the author was editing; the server has another version of it. */
  readonly from: string;
  readonly copy: string;
  readonly copyTitle: string;
  /** The title the local version had before it became a copy. */
  readonly title: string;
}

/** Asked before an export with parts off the page or the margins, or with overflowing text. */
function ExportWarningsDialog({
  warnings,
  onCancel,
  onExport,
}: {
  warnings: ExportWarnings;
  onCancel: () => void;
  onExport: () => void;
}): ReactElement {
  const backdrop = useModal();
  return (
    <div ref={backdrop} className="dialog-backdrop" onClick={onCancel}>
      <div
        className="dialog"
        role="alertdialog"
        aria-label={ui.editor.warningsTitle}
        onClick={(e) => e.stopPropagation()}
        data-testid="export-warnings"
      >
        <strong>{ui.editor.warningsTitle}</strong>
        <ul>
          {warnings.offPage.length > 0 && <li>{ui.editor.warnOffPage(warnings.offPage.length)}</li>}
          {warnings.offMargin.length > 0 && (
            <li>{ui.editor.warnOffMargin(warnings.offMargin.length)}</li>
          )}
          {warnings.overflowing.length > 0 && (
            <li>{ui.editor.warnOverflow(warnings.overflowing.length)}</li>
          )}
        </ul>
        <div className="buttons">
          {/* The focus starts here, not on the menu button behind the dialog. */}
          <button onClick={onCancel} autoFocus data-testid="export-cancel">
            {ui.editor.cancel}
          </button>
          <button onClick={onExport} data-testid="export-anyway">
            {ui.editor.exportAnyway}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The author decides what stays after a conflict (ADR-015). Nothing depends on the answer for
 * safety: the copy exists already, and closing the tab simply keeps both schematics.
 */
function ConflictDialog({
  conflict,
  mine,
  flush,
  onKeep,
}: {
  conflict: Conflict;
  mine: () => Doc;
  flush: () => Promise<void>;
  onKeep: () => void;
}): ReactElement {
  const [busy, setBusy] = useState(false);
  const backdrop = useModal();
  const [error, setError] = useState<string>();
  const c = ui.editor;

  /** Drop the copy and open the original again, as the server has it now. */
  const backToOriginal = async () => {
    await api.deleteDocument(conflict.copy);
    await cache.delete(conflict.copy);
    // A fresh page: the application still believes it shows the original (the address was
    // changed silently), so a navigation inside it would change nothing.
    window.location.replace(docPath(conflict.from));
  };
  const run = (action: (revision: number) => Promise<void>) => async () => {
    setBusy(true);
    setError(undefined);
    try {
      // The copy must be on the server before anything is removed in its favour.
      await flush();
      const original = await api.getDocument(conflict.from);
      await action(original.meta.revision);
    } catch (e) {
      const gone = e instanceof ApiError && e.status === 404;
      const again = e instanceof ApiError && e.status === 409;
      setError(
        gone
          ? c.conflictOriginalGone
          : again
            ? c.conflictChangedAgain
            : `${c.conflictFailed}: ${String(e)}`,
      );
      setBusy(false);
    }
  };
  const takeMine = run(async (revision) => {
    await api.saveDocument(conflict.from, revision, { ...mine(), title: conflict.title });
    await backToOriginal();
  });
  const takeTheirs = run(backToOriginal);

  return (
    <div ref={backdrop} className="dialog-backdrop">
      <div
        className="dialog conflict-dialog"
        role="alertdialog"
        aria-label={c.conflictTitle}
        data-testid="conflict-notice"
      >
        <strong>{c.conflictTitle}</strong>
        <p>{c.conflictNotice(conflict.copyTitle)}</p>
        <div className="choices">
          <button onClick={onKeep} disabled={busy} autoFocus data-testid="conflict-dismiss">
            {c.conflictKeep}
          </button>
          <span className="hint">{c.conflictKeepHint}</span>
          <button onClick={() => void takeMine()} disabled={busy} data-testid="conflict-mine">
            {c.conflictMine}
          </button>
          <span className="hint">{c.conflictMineHint}</span>
          <button onClick={() => void takeTheirs()} disabled={busy} data-testid="conflict-theirs">
            {c.conflictTheirs}
          </button>
          <span className="hint">{c.conflictTheirsHint}</span>
        </div>
        {busy && <p role="status">{c.conflictBusy}</p>}
        {error && (
          <p className="error" role="alert" data-testid="conflict-error">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/** Zoom in %, applied on Enter or when the field is left (not on every keystroke). */
function ZoomField({ zoom, onZoom }: { zoom: number; onZoom: (v: number) => void }): ReactElement {
  const [text, setText] = useState(String(zoom));
  const [shown, setShown] = useState(zoom);
  if (shown !== zoom) {
    setShown(zoom);
    setText(String(zoom));
  }
  const apply = () => {
    const v = Number(text);
    if (v >= 10 && v <= 800) onZoom(v);
    else setText(String(zoom));
  };
  return (
    <input
      type="number"
      min={10}
      max={800}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => isEnter(e.code) && apply()}
      aria-label={ui.editor.zoom}
      data-testid="zoom-input"
    />
  );
}

function Editor({
  id,
  fonts,
  opened,
  currentRef,
}: {
  id: string;
  fonts: FontSet;
  opened: Opened;
  currentRef: RefObject<Current | null>;
}): ReactElement {
  const initial: Doc = opened.doc;
  const store = useMemo(() => new EditorStore(initial, { fonts }), [initial, fonts]);
  const st = useEditor(store);
  const theme = useDocTheme(id);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [viewport, setViewport] = useState<Viewport>(UNFITTED);
  const fitted = useRef(false);
  const [save, setSave] = useState<SaveStatus>('idle');
  /** Why the server refused the last save, when it was for a limit (ADR-047). */
  const [refused, setRefused] = useState<keyof typeof ui.editor.saveRefused>();
  const saveText =
    save === 'error' && refused !== undefined
      ? ui.editor.saveRefused[refused]
      : ui.editor.save[save];
  /** The conflict the author has to decide about (ADR-015); the local version is already a copy. */
  const [conflict, setConflict] = useState<Conflict>();
  const [preview, setPreview] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string>();
  const [student, setStudent] = useState(false);
  const [cutMark, setCutMarkState] = useState(loadCutMark);
  const setCutMark = (on: boolean) => {
    setCutMarkState(on);
    saveCutMark(on);
  };
  /** Narrow window (ADR-032): the side panel slid over the canvas; CSS shows it only there. */
  const [drawer, setDrawer] = useState<'catalog' | 'properties' | null>(null);
  const toggleDrawer = (which: 'catalog' | 'properties') => {
    // A field being edited in the panel commits on blur before the panel hides.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
    setDrawer((d) => (d === which ? null : which));
  };
  const closeDrawer = () => {
    // Nothing slid over (a wide window): a chosen tool keeps the focus as before.
    if (!drawer) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
    setDrawer(null);
  };
  /** Export waiting for the author's answer to the warnings. */
  const [pending, setPending] = useState<{ mode: ExportMode; warnings: ExportWarnings }>();
  const canvasHost = useRef<HTMLDivElement>(null);
  const page = pageSize(st.doc.page.format, st.doc.page.orientation);

  const fit = useCallback(() => setViewport(fitPage(page, size)), [page, size]);
  const onSize = useCallback(
    (s: { w: number; h: number }) => {
      setSize(s);
      if (!fitted.current && s.w > 0) {
        fitted.current = true;
        setViewport(
          fitPage(pageSize(store.committedDoc.page.format, store.committedDoc.page.orientation), s),
        );
      }
    },
    [store],
  );

  // Autosave: every committed change goes to the cache at once and to the server after a pause.
  // The session is made by the effect, not by useMemo: a disposed session must not come back
  // when React runs the effect twice in development.
  const sessionRef = useRef<DocSession>(undefined);
  useEffect(() => {
    const session = new DocSession(engine, id, {
      onStatus: setSave,
      onRefused: (error) => {
        const code = refusalCode(error);
        setRefused(code === 'too-many-documents' || code === 'title-too-long' ? code : undefined);
      },
      onConflict: (r) => {
        // The local version lives on as a new document: same editor, new title and address.
        setConflict({
          from: r.from,
          copy: r.id,
          copyTitle: r.title,
          title: store.committedDoc.title,
        });
        navigate(docPath(r.id), { replace: true, silent: true });
        store.run(setTitle(r.title));
      },
    });
    sessionRef.current = session;
    currentRef.current = () => ({ id: session.id, doc: store.committedDoc });
    session.start(opened);
    let rev = store.getState().revision;
    const off = store.subscribe(() => {
      const s = store.getState();
      if (s.revision !== rev) {
        rev = s.revision;
        session.schedule(store.committedDoc);
      }
    });
    const hide = () => void session.flush();
    const online = () => session.retryNow();
    window.addEventListener('pagehide', hide);
    window.addEventListener('online', online);
    return () => {
      off();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('online', online);
      // Leaving the editor: send what waits; the session itself reports nothing any more.
      void session.flush();
      session.dispose();
    };
  }, [id, store, opened, currentRef]);

  // Keyboard (ADR-011).
  useEffect(() => {
    const mac = isMacPlatform(navigator.platform);
    const onKey = (e: KeyboardEvent) => {
      const action = keyAction(e, mac);
      if (!action) return;
      // Arrows with nothing to move, or with a menu open, stay the browser's (ADR-033).
      if (
        isNudge(action) &&
        (store.getState().selection.length === 0 ||
          document.querySelector('[role=menu], .context-menu') !== null)
      )
        return;
      e.preventDefault();
      // The preview dialog is modal: the editor behind it does not react; Esc closes it.
      // The conflict dialog waits for a decision: no editing behind it, and Esc does not decide.
      if (conflict) return;
      if (shortcuts) {
        if (action === 'escape') setShortcuts(false);
        return;
      }
      if (preview || pending) {
        if (action === 'escape') {
          // The question lies over the preview: Esc closes the upper window only.
          if (pending) setPending(undefined);
          else setPreview(false);
        }
        return;
      }
      if (action === 'fit') fit();
      else store.key(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store, fit, preview, pending, conflict, shortcuts]);

  // Dev hook for e2e.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    window.ecdeDebug = {
      store,
      toClient: (p) => {
        const r = canvasHost.current?.getBoundingClientRect();
        const s = toScreen(viewport, p);
        return { x: s.x + (r?.left ?? 0), y: s.y + (r?.top ?? 0) };
      },
      // Not `fitted.current`: the ref turns true before the render that brings the fitted
      // viewport into this closure, and a test starting in between aims at stale points.
      ready: () => viewport !== UNFITTED,
      zoom: () => zoomPercent(viewport),
      docId: () => sessionRef.current?.id ?? id,
      flush: () => sessionRef.current?.flush() ?? Promise.resolve(),
    };
    return () => {
      // The next screen must not read the state of an editor that is gone.
      window.ecdeDebug = undefined;
    };
  }, [store, viewport, id]);

  const doExport = async (mode: ExportMode) => {
    setPending(undefined);
    setBusy(true);
    setPdfError(undefined);
    try {
      const doc = store.committedDoc;
      const opts = { mode, student, cutMark };
      download(await exportPdf(doc, fonts, opts), pdfFileName(doc, opts));
    } catch (e) {
      setPdfError(String(e));
    } finally {
      setBusy(false);
    }
  };
  /** Export warns about content over the margins or the sheet and about overflowing text (SPEC §4). */
  const requestExport = (mode: ExportMode) => {
    const doc = store.committedDoc;
    const warnings = exportWarnings(doc, store.layout(doc) ?? layoutDocument(doc, fonts));
    if (mode !== 'control' && hasWarnings(warnings)) setPending({ mode, warnings });
    else void doExport(mode);
  };

  const zoom = Math.round(zoomPercent(viewport));
  const center = () => ({ x: size.w / 2, y: size.h / 2 });
  const zoomBy = (factor: number) => setViewport((vp) => zoomAt(vp, center(), factor));
  const twoUpAllowed = st.doc.page.format === 'A5';
  return (
    <div className={`editor${drawer ? ` show-${drawer}` : ''}`}>
      <header className="topbar">
        <BackToLibrary />
        <button
          className={`drawer-btn${drawer === 'catalog' ? ' active' : ''}`}
          onClick={() => toggleDrawer('catalog')}
          aria-expanded={drawer === 'catalog'}
          data-testid="open-catalog"
        >
          {ui.editor.catalog}
        </button>
        <button
          className={`drawer-btn${drawer === 'properties' ? ' active' : ''}`}
          onClick={() => toggleDrawer('properties')}
          aria-expanded={drawer === 'properties'}
          data-testid="open-properties"
        >
          {ui.editor.properties}
        </button>
        <span className="vsep" />
        <strong className="doc-title" title={st.doc.title} data-testid="doc-title">
          {st.doc.title}
        </strong>
        <span
          className={`status status-${save}`}
          title={
            save === 'error' && refused !== undefined
              ? ui.editor.saveRefusedHint[refused]
              : undefined
          }
          data-testid="save-status"
        >
          {saveText}
        </span>
        <span className="vsep" />
        <button
          className="btn-quiet btn-icon"
          onClick={() => store.undo()}
          disabled={!st.canUndo}
          title={ui.editor.undoHint}
          aria-label={ui.editor.undo}
          data-testid="undo"
        >
          ↶
        </button>
        <button
          className="btn-quiet btn-icon"
          onClick={() => store.redo()}
          disabled={!st.canRedo}
          title={ui.editor.redoHint}
          aria-label={ui.editor.redo}
          data-testid="redo"
        >
          ↷
        </button>
        <span className="vsep" />
        <span className="zoom" title={ui.editor.zoom}>
          <button
            onClick={() => zoomBy(1 / ZOOM_STEP)}
            title={ui.editor.zoomOut}
            aria-label={ui.editor.zoomOut}
            data-testid="zoom-out"
          >
            −
          </button>
          <ZoomField
            zoom={zoom}
            onZoom={(v) => setViewport((vp) => setZoomPercent(vp, v, center()))}
          />
          <span className="unit">%</span>
          <button
            onClick={() => zoomBy(ZOOM_STEP)}
            title={ui.editor.zoomIn}
            aria-label={ui.editor.zoomIn}
            data-testid="zoom-in"
          >
            +
          </button>
        </span>
        <button className="btn-quiet" onClick={fit} data-testid="fit">
          {ui.editor.fit}
        </button>
        <span className="messages">
          {st.message &&
            st.message.code !== 'designator-taken' &&
            st.message.code !== 'designator-empty' &&
            st.message.code !== 'designator-format' &&
            st.message.code !== 'designator-pins' && (
              <span className="error" role="status" title={errorText(st.message)}>
                {errorText(st.message)}
              </span>
            )}
          {busy && <span>{ui.editor.pdfBusy}</span>}
          {pdfError && (
            <span className="error" role="alert" title={pdfError}>
              {`${ui.editor.pdfError}: ${pdfError}`}
            </span>
          )}
        </span>
        <button
          onClick={() => {
            setPdfError(undefined);
            setPreview(true);
          }}
          data-testid="preview"
        >
          {ui.editor.preview}
        </button>
        <Menu label={`${ui.editor.download} ▾`} testId="export-menu" buttonClass="primary">
          <MenuItem
            onSelect={() => requestExport('single')}
            disabled={busy}
            hint={ui.editor.exportSingleHint}
            testId="export-single"
          >
            {ui.editor.exportSingle}
          </MenuItem>
          <MenuItem
            onSelect={() => requestExport('two-up')}
            disabled={busy || !twoUpAllowed}
            hint={twoUpAllowed ? ui.editor.exportTwoUpHint : ui.editor.twoUpOnlyA5}
            testId="export-two-up"
          >
            {ui.editor.exportTwoUp}
          </MenuItem>
          <MenuItem
            onSelect={() => requestExport('control')}
            disabled={busy}
            hint={ui.editor.exportControlHint}
            testId="export-control"
          >
            {ui.editor.exportControl}
          </MenuItem>
          <MenuSeparator />
          <label className="check">
            {/* An item of the menu (the arrows reach it) that keeps the menu open. */}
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
          <label className="check">
            <input
              type="checkbox"
              role="menuitemcheckbox"
              checked={cutMark}
              disabled={!twoUpAllowed}
              onChange={(e) => setCutMark(e.target.checked)}
              data-testid="cut-mark"
            />
            <span>
              {ui.editor.cutMark}
              <small>{twoUpAllowed ? ui.editor.cutMarkHint : ui.editor.twoUpOnlyA5}</small>
            </span>
          </label>
        </Menu>
      </header>
      <CatalogPanel
        store={store}
        fonts={fonts}
        onChoose={closeDrawer}
        onShortcuts={() => setShortcuts(true)}
      />
      {drawer && (
        <div
          className="drawer-backdrop"
          onPointerDown={closeDrawer}
          data-testid="drawer-backdrop"
        />
      )}
      <main className="center" ref={canvasHost}>
        <Canvas
          store={store}
          fonts={fonts}
          viewport={viewport}
          onViewport={setViewport}
          onSize={onSize}
          keysOff={preview || shortcuts || pending !== undefined || conflict !== undefined}
        />
      </main>
      <PropertiesPanel store={store} theme={theme} />
      {preview && (
        <PreviewDialog
          doc={st.doc}
          fonts={fonts}
          student={student}
          onStudent={setStudent}
          cutMark={cutMark}
          onCutMark={setCutMark}
          onDownload={requestExport}
          busy={busy}
          error={pdfError}
          onClose={() => setPreview(false)}
        />
      )}
      {pending && (
        <ExportWarningsDialog
          warnings={pending.warnings}
          onCancel={() => setPending(undefined)}
          onExport={() => void doExport(pending.mode)}
        />
      )}
      {shortcuts && <ShortcutsDialog onClose={() => setShortcuts(false)} />}
      {/* The last: over any window that was open when the conflict was found. */}
      {conflict && (
        <ConflictDialog
          conflict={conflict}
          mine={() => store.committedDoc}
          flush={() => sessionRef.current?.flush() ?? Promise.resolve()}
          onKeep={() => setConflict(undefined)}
        />
      )}
    </div>
  );
}
