import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { setTitle } from '../../commands/sheet.ts';
import { newDocument } from '../../model/document.ts';
import { ApiError, isUnreachable } from '../../storage/api.ts';
import type { CacheEntry } from '../../storage/cache.ts';
import { MAX_TITLE_LENGTH, type Backup, type DocMeta, type Theme } from '../../storage/contract.ts';
import type { Reportable } from '../../storage/sync.ts';
import { docFile, parseBackupFile, parseDocFile, safeFileName } from '../../storage/exchange.ts';
import { adoptLegacyDraft } from '../../storage/legacy-draft.ts';
import { docPath, navigate } from '../router.ts';
import { downloadJson } from '../download.ts';
import { api, cache, engine, formatDateTime, idb, newId, user } from '../services.ts';
import { ui } from '../strings.ts';
import { ConfirmDialog, PromptDialog } from './dialogs.tsx';
import { errorMessage, refusalCode } from './errors.ts';
import {
  filterDocs,
  queryFromSearch,
  searchFromQuery,
  sortDocs,
  themeCounts,
  type ListQuery,
  type ThemeFilter,
} from './filter.ts';
import { ThemeNav } from './ThemeNav.tsx';
import { UserMenu } from '../auth/UserMenu.tsx';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../Menu.tsx';

const L = ui.library;

interface Listing {
  readonly docs: readonly DocMeta[];
  readonly themes: readonly Theme[];
  /** The server was not reachable: `docs` are the documents cached on this computer. */
  readonly offline: boolean;
}

/** A cached schematic as a row of the list; one the server never had has no dates. */
const cachedMeta = (e: CacheEntry): DocMeta =>
  e.meta
    ? { ...e.meta, title: e.doc.title, subtitle: e.doc.subtitle }
    : {
        id: e.id,
        title: e.doc.title,
        subtitle: e.doc.subtitle,
        themeId: e.themeId,
        sheetFormat: e.doc.page.format,
        orientation: e.doc.page.orientation,
        lang: e.doc.lang,
        createdAt: '',
        updatedAt: '',
        revision: 1,
        visibility: 'private',
      };

/** What is on this computer, shown when the server is not reachable. */
async function cachedListing(): Promise<Listing> {
  const docs = (await cache.all()).map(cachedMeta);
  return { docs, themes: [], offline: true };
}

/** A conflict or a refusal nobody saw, in words; a refusal for a limit (ADR-047) names it. */
async function awayNotice(r: Reportable): Promise<string> {
  if (r.kind === 'conflict') return L.conflictWhileAway(r.title);
  const code = refusalCode(r.error);
  if (code !== 'too-many-documents' && code !== 'title-too-long') return L.refusedWhileAway;
  const title = (await cache.get(r.id))?.doc.title ?? '';
  return code === 'too-many-documents' ? L.tooManyWhileAway(title) : L.titleTooLongWhileAway(title);
}

async function loadListing(): Promise<Listing> {
  try {
    // First what waits on this computer, so that the list already shows it.
    await engine.pushAll();
    const [docs, themes] = await Promise.all([api.listDocuments(), api.listThemes()]);
    // A schematic the server refused to take (a limit, ADR-047) exists only on this computer:
    // it stays in the list, so that it can be opened, corrected or deleted.
    const known = new Set(docs.map((d) => d.id));
    const waiting = (await cache.all())
      .filter((e) => e.dirty && e.meta === null && !known.has(e.id))
      .map(cachedMeta);
    return { docs: [...waiting, ...docs], themes, offline: false };
  } catch (e) {
    if (isUnreachable(e)) return cachedListing();
    throw e;
  }
}

/**
 * The single draft of the earlier editor becomes a document of the list, once per page load:
 * React runs effects twice in development, and two runs would both find the draft.
 */
let adoption: Promise<string | null> | undefined;
const adoptDraftOnce = (): Promise<string | null> =>
  (adoption ??= adoptLegacyDraft(idb, engine).catch(() => null));

/** The author is told about the adopted draft once, by the page that is really on screen. */
let adoptionAnnounced = false;

type Modal =
  | { kind: 'rename'; doc: DocMeta }
  | { kind: 'delete'; doc: DocMeta }
  | { kind: 'delete-theme'; theme: Theme }
  | { kind: 'restore'; backup: Backup };

const themeValue = (f: ThemeFilter): string =>
  f.kind === 'all' ? '' : f.kind === 'none' ? '-' : f.id;

const themeFilter = (v: string): ThemeFilter =>
  v === '' ? { kind: 'all' } : v === '-' ? { kind: 'none' } : { kind: 'theme', id: v };

/** «Мои схемы» (SPEC §2.1). */
export function LibraryPage({ search }: { search: string }): ReactElement {
  const query = useMemo(() => queryFromSearch(search), [search]);
  const [listing, setListing] = useState<Listing>();
  const [fatal, setFatal] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<Modal>();
  const docInput = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);

  /** Notices about changes that waited: they stay until the author closes them. */
  const [away, setAway] = useState<readonly string[]>([]);

  /** Is this page still on screen? A slow load goes on after the author has left it. */
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    try {
      const next = await loadListing();
      // Nobody would see the notices here: they wait in the engine for the next page.
      if (!onScreen.current) return;
      setListing(next);
      // Conflicts and refusals no editor was open to show (also from the editor just left).
      // Without a connection the list of what was sent is not known yet: they wait as well.
      const notices = next.offline
        ? []
        : await Promise.all(engine.takeUnreported().map(awayNotice));
      // The same refusal comes back on every reload while the change waits: say it once.
      if (notices.length > 0) setAway((old) => [...new Set([...old, ...notices])]);
      setFatal(undefined);
    } catch (e) {
      setFatal(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const adopted = await adoptDraftOnce();
      if (!live) return;
      if (adopted !== null && !adoptionAnnounced) {
        adoptionAnnounced = true;
        setNotice(L.draftAdopted);
      }
      await reload();
    })();
    const online = () => void reload();
    window.addEventListener('online', online);
    return () => {
      live = false;
      window.removeEventListener('online', online);
    };
  }, [reload]);

  const setQuery = (patch: Partial<ListQuery>) =>
    navigate(`/${searchFromQuery({ ...query, ...patch })}`, { replace: true });

  /** Run an action against the server, then show the fresh list. Returns false when it failed. */
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    let ok = true;
    try {
      const message = await fn();
      if (typeof message === 'string') setNotice(message);
    } catch (e) {
      ok = false;
      setError(errorMessage(e));
    }
    await reload();
    setBusy(false);
    return ok;
  };

  const create = async () => {
    setBusy(true);
    setError(undefined);
    const id = await engine.createLocal(newDocument());
    // Without a connection the new document waits in the cache; the editor opens it anyway.
    const result = await engine.push(id);
    if (result.kind === 'error' && refusalCode(result.error) === 'too-many-documents') {
      // The list is full (ADR-047): nothing was drawn yet, so the empty schematic is dropped
      // here instead of opening an editor whose work the server would never take.
      engine.acknowledge(result);
      await cache.delete(id);
      setError(errorMessage(result.error));
      setBusy(false);
      return;
    }
    navigate(docPath(id));
  };

  const rename = async (doc: DocMeta, text: string): Promise<string | undefined> => {
    try {
      const current = await api.getDocument(doc.id);
      const next = setTitle(text)(current.doc);
      if (next !== current.doc) await api.saveDocument(doc.id, current.meta.revision, next);
    } catch (e) {
      // An empty title keeps the dialog open; anything else is reported on the page.
      const message = errorMessage(e);
      if (message === L.errors.titleEmpty) return message;
      setError(message);
    }
    setModal(undefined);
    await reload();
    return undefined;
  };

  const exportDoc = (doc: DocMeta) =>
    act(async () => {
      const stored = await api.getDocument(doc.id);
      downloadJson(docFile(doc.id, stored.doc), `${safeFileName(stored.doc.title)}.ecde.json`);
    });

  const importDoc = (file: File) =>
    act(async () => {
      const { id, doc } = parseDocFile(await file.text());
      // The id from the file is kept only while it is free: an existing schematic is never
      // overwritten, and importing the same file twice gives two schematics.
      const taken = (await api.listDocuments()).some((d) => d.id === id);
      try {
        await api.createDocument(taken ? newId() : id, doc, null);
      } catch (e) {
        // Taken by a deleted schematic. A full list (ADR-047) is not that: no second try.
        if (!(e instanceof ApiError && e.status === 409) || e.code === 'too-many-documents')
          throw e;
        await api.createDocument(newId(), doc, null);
      }
      return L.imported(doc.title);
    });

  const backup = () =>
    act(async () => {
      const data = await api.backup();
      const day = data.exportedAt.slice(0, 10);
      downloadJson(data, `ECDE резервная копия ${day}.json`);
    });

  const pickBackup = async (file: File) => {
    setError(undefined);
    setNotice(undefined);
    try {
      setModal({ kind: 'restore', backup: parseBackupFile(await file.text()) });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  /** Theme actions answer with the theme, not with a notice. */
  const themeAction = (fn: () => Promise<unknown>): void =>
    void act(async () => {
      await fn();
    });

  /** Naming a theme: the error goes back to the name field, not to the page. */
  const nameTheme = async (fn: () => Promise<unknown>): Promise<string | undefined> => {
    setBusy(true);
    try {
      await fn();
      await reload();
      return undefined;
    } catch (e) {
      return errorMessage(e);
    } finally {
      setBusy(false);
    }
  };

  if (fatal) {
    return (
      <div className="library">
        <h1>{L.title}</h1>
        <p className="error" role="alert">
          {fatal}
        </p>
        <button onClick={() => void reload()}>{L.retry}</button>
      </div>
    );
  }
  if (!listing) return <p className="loading">{L.loading}</p>;

  const { docs, themes, offline } = listing;
  const themeName = new Map(themes.map((t) => [t.id, t.name]));
  const themeIndex = new Map(themes.map((t, i) => [t.id, i]));
  const counts = themeCounts(docs, themes);
  // A theme that no longer exists (an old link) selects the whole list, as `filterDocs` does.
  const current =
    query.theme.kind === 'theme' && !themeName.has(query.theme.id) ? '' : themeValue(query.theme);
  const heading =
    current === '' ? L.allDocs : current === '-' ? L.noTheme : (themeName.get(current) ?? '');
  const shown = sortDocs(filterDocs(docs, themes, query), query.sort);
  const online = !offline && !busy;

  return (
    <div className="library" data-testid="library">
      <header className="library-head">
        <h1>{L.title}</h1>
        <input
          type="search"
          className="library-search"
          value={query.q}
          placeholder={L.searchHint}
          aria-label={L.search}
          onChange={(e) => setQuery({ q: e.target.value })}
          data-testid="library-search"
        />
        <a
          href="/shared"
          onClick={(e) => {
            e.preventDefault();
            navigate('/shared');
          }}
          data-testid="to-shared"
        >
          {ui.shared.link}
        </a>
        <span className="spacer" />
        <Menu label={`${L.files} ▾`} testId="library-files" buttonClass="quiet">
          <MenuItem
            onSelect={() => docInput.current?.click()}
            disabled={!online}
            testId="doc-import"
          >
            {L.importDoc}
          </MenuItem>
          <MenuItem onSelect={() => void backup()} disabled={!online} testId="backup">
            {L.backup}
          </MenuItem>
          <MenuItem
            onSelect={() => backupInput.current?.click()}
            disabled={!online}
            testId="restore"
          >
            {L.restore}
          </MenuItem>
        </Menu>
        <button
          className="btn btn-primary"
          onClick={() => void create()}
          disabled={busy}
          data-testid="doc-create"
        >
          + {L.create}
        </button>
        <UserMenu online={online} />
        <input
          ref={docInput}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="doc-import-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importDoc(file);
          }}
        />
        <input
          ref={backupInput}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="restore-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void pickBackup(file);
          }}
        />
      </header>

      <div className="library-layout">
        <ThemeNav
          themes={themes}
          counts={counts}
          current={current}
          offline={offline}
          online={online}
          onSelect={(value) => setQuery({ theme: themeFilter(value) })}
          onCreate={(name) => nameTheme(() => api.createTheme(newId(), name))}
          onRename={(theme, name) => nameTheme(() => api.renameTheme(theme.id, name))}
          onOrder={(ids) => themeAction(() => api.orderThemes(ids))}
          onDelete={(theme) => setModal({ kind: 'delete-theme', theme })}
        />
        <main className="library-main">
          {offline && (
            <p className="banner" role="status" data-testid="library-offline">
              {L.offline} <button onClick={() => void reload()}>{L.retry}</button>
            </p>
          )}
          {away.length > 0 && (
            <div className="banner" role="alert" data-testid="library-away">
              {away.map((text, i) => (
                <p key={i}>{text}</p>
              ))}
              <button onClick={() => setAway([])}>{ui.editor.conflictDismiss}</button>
            </div>
          )}
          {error && (
            <p className="error" role="alert" data-testid="library-error">
              {error}
            </p>
          )}
          {notice && (
            <p className="notice" role="status" data-testid="library-notice">
              {notice}
            </p>
          )}

          <div className="list-head">
            <h2>{heading}</h2>
            <span className="muted" data-testid="library-count">
              {L.count(shown.length, docs.length)}
            </span>
            <span className="spacer" />
            <select
              value={query.sort}
              aria-label={L.sort}
              onChange={(e) => setQuery({ sort: e.target.value === 'title' ? 'title' : 'updated' })}
              data-testid="library-sort"
            >
              <option value="updated">{L.sortUpdated}</option>
              <option value="title">{L.sortTitle}</option>
            </select>
          </div>

          {docs.length === 0 ? (
            <div className="empty-start" data-testid="library-empty">
              <h3>{L.empty}</h3>
              <button
                className="btn btn-primary"
                onClick={() => void create()}
                disabled={busy}
                data-testid="empty-create"
              >
                + {L.create}
              </button>
              {/* The author's open schematics, the examples among them; read from the server. */}
              {user?.role === 'student' && !offline && (
                <>
                  <button
                    className="btn"
                    onClick={() => navigate('/shared')}
                    data-testid="empty-examples"
                  >
                    {L.emptyExamples}
                  </button>
                  <p className="hint">{L.emptyExamplesHint}</p>
                </>
              )}
            </div>
          ) : shown.length === 0 ? (
            <p className="hint" data-testid="library-empty">
              {L.nothingFound}
            </p>
          ) : (
            <table className="library-table">
              <thead>
                <tr>
                  <th>{L.colTitle}</th>
                  <th>{L.colTheme}</th>
                  <th>{L.colFormat}</th>
                  <th>{L.colLang}</th>
                  <th>{L.colUpdated}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.id} data-testid="doc-row" data-doc-id={d.id}>
                    <td>
                      <a
                        href={docPath(d.id)}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          navigate(docPath(d.id));
                        }}
                        data-testid="doc-open"
                      >
                        {d.title}
                      </a>
                      {d.subtitle !== '' && <span className="subtitle">{d.subtitle}</span>}
                      {d.visibility === 'shared' && (
                        <span className="badge" data-testid="doc-shared">
                          {ui.shared.sharedBadge}
                        </span>
                      )}
                    </td>
                    <td>
                      {d.themeId !== null && themeIndex.has(d.themeId) ? (
                        <span
                          className={`chip chip-${(themeIndex.get(d.themeId) ?? 0) % 6}`}
                          data-testid="doc-theme"
                        >
                          {themeName.get(d.themeId)}
                        </span>
                      ) : (
                        <span data-testid="doc-theme" />
                      )}
                    </td>
                    <td className="muted">{L.formatName(d.sheetFormat, d.orientation)}</td>
                    <td className="muted">{L.langName[d.lang]}</td>
                    <td className="muted">
                      {d.updatedAt === '' ? L.notSent : formatDateTime(d.updatedAt)}
                    </td>
                    <td className="actions">
                      <Menu label="⋯" testId="doc-menu" buttonClass="quiet" title={L.rowMenu}>
                        <MenuItem onSelect={() => navigate(docPath(d.id))} testId="doc-open-item">
                          {L.open}
                        </MenuItem>
                        <MenuItem
                          onSelect={() => setModal({ kind: 'rename', doc: d })}
                          disabled={!online}
                          testId="doc-rename"
                        >
                          {L.rename}
                        </MenuItem>
                        <MenuItem
                          onSelect={() =>
                            void act(async () => {
                              await api.duplicateDocument(d.id, newId(), L.copyOf(d.title));
                            })
                          }
                          disabled={!online}
                          testId="doc-duplicate"
                        >
                          {L.duplicate}
                        </MenuItem>
                        <MenuItem
                          onSelect={() => void exportDoc(d)}
                          disabled={!online}
                          title={L.exportHint}
                          testId="doc-export"
                        >
                          {L.exportItem}
                        </MenuItem>
                        <MenuItem
                          onSelect={() =>
                            void act(async () => {
                              const open = d.visibility !== 'shared';
                              await api.setVisibility(d.id, open ? 'shared' : 'private');
                              return open
                                ? ui.shared.sharedNotice(d.title)
                                : ui.shared.unsharedNotice(d.title);
                            })
                          }
                          disabled={!online}
                          testId="doc-share"
                        >
                          {d.visibility === 'shared' ? ui.shared.unshare : ui.shared.share}
                        </MenuItem>
                        {!offline && (
                          <>
                            <MenuSeparator />
                            <MenuLabel>{L.moveTo}</MenuLabel>
                            {[{ id: '', name: L.noTheme }, ...themes].map((t) => (
                              <MenuItem
                                key={t.id}
                                onSelect={() =>
                                  void act(async () => {
                                    await api.moveDocument(d.id, t.id === '' ? null : t.id);
                                  })
                                }
                                disabled={busy}
                                checked={
                                  (d.themeId !== null && themeName.has(d.themeId)
                                    ? d.themeId
                                    : '') === t.id
                                }
                                testId="doc-move"
                                data-theme-id={t.id}
                              >
                                {t.name}
                              </MenuItem>
                            ))}
                          </>
                        )}
                        <MenuSeparator />
                        <MenuItem
                          onSelect={() => setModal({ kind: 'delete', doc: d })}
                          disabled={!online}
                          danger
                          testId="doc-delete"
                        >
                          {L.deleteItem}
                        </MenuItem>
                      </Menu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </main>

        {modal?.kind === 'rename' && (
          <PromptDialog
            title={L.renameTitle}
            label={L.colTitle}
            initial={modal.doc.title}
            maxLength={MAX_TITLE_LENGTH}
            submit={L.rename}
            onSubmit={(text) => rename(modal.doc, text)}
            onCancel={() => setModal(undefined)}
          />
        )}
        {modal?.kind === 'delete' && (
          <ConfirmDialog
            title={L.deleteTitle}
            danger
            text={L.deleteText(modal.doc.title)}
            confirm={L.delete}
            onCancel={() => setModal(undefined)}
            onConfirm={() => {
              const { id } = modal.doc;
              setModal(undefined);
              void act(async () => {
                await api.deleteDocument(id);
                await cache.delete(id);
              });
            }}
          />
        )}
        {modal?.kind === 'delete-theme' && (
          <ConfirmDialog
            title={L.deleteThemeTitle}
            danger
            text={L.deleteThemeText(
              modal.theme.name,
              docs.filter((d) => d.themeId === modal.theme.id).length,
            )}
            confirm={L.delete}
            onCancel={() => setModal(undefined)}
            onConfirm={() => {
              const { id } = modal.theme;
              setModal(undefined);
              themeAction(() => api.deleteTheme(id));
            }}
          />
        )}
        {modal?.kind === 'restore' && (
          <ConfirmDialog
            title={L.restoreTitle}
            text={L.restoreText(modal.backup.documents.length, modal.backup.themes.length)}
            confirm={L.restoreOk}
            onCancel={() => setModal(undefined)}
            onConfirm={() => {
              const data = modal.backup;
              setModal(undefined);
              void act(async () => {
                const r = await api.restore(data);
                return L.restored(r.documents, r.themes, r.newIds);
              });
            }}
          />
        )}
      </div>
    </div>
  );
}
