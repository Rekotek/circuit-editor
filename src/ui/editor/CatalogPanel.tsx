import { useMemo, useState, type ReactElement } from 'react';
import { isElementSet, type ElementSet, type SectionId } from '../../catalog/index.ts';
import { setPlacements } from '../../editor/element-set.ts';
import { searchSections } from '../../catalog/search.ts';
import type { EditorStore, Tool } from '../../editor/store.ts';
import type { Doc } from '../../model/document.ts';
import { boundsOf, partBounds } from '../../model/geometry.ts';
import { ScenePrims } from '../../render-svg/index.ts';
import { documentScene, type FontSet } from '../../scene/index.ts';
import type { SymbolDef } from '../../model/symbol.ts';
import { ui } from '../strings.ts';
import { partsDoc, singlePartDoc } from '../../model/single-part.ts';
import { loadOpenSections, saveOpenSections, toggleSection } from './catalog-open.ts';
import { useEditor } from './use-editor.ts';

const NO_LABELS = { designator: null, value: '' };
const ORIGIN = { x: 0, y: 0, rotation: 0, mirror: false } as const;

/** The parts of a palette row, unlabelled, around the origin. */
const iconDoc = (entry: SymbolDef | ElementSet): Doc =>
  isElementSet(entry)
    ? partsDoc(setPlacements(entry, ORIGIN, 0, false).map((e) => ({ ...e, labels: NO_LABELS })))
    : singlePartDoc(entry, ORIGIN, NO_LABELS);

function SymbolIcon({ sym, fonts }: { sym: SymbolDef | ElementSet; fonts: FontSet }): ReactElement {
  const { items, box } = useMemo(() => {
    const doc = iconDoc(sym);
    const boxes = doc.parts.map((p) => partBounds(doc, p));
    const b =
      boxes.length > 0
        ? boundsOf(
            boxes.flatMap((q) => [
              { x: q.x0, y: q.y0 },
              { x: q.x1, y: q.y1 },
            ]),
          )
        : { x0: 0, y0: 0, x1: 0, y1: 0 };
    return { items: documentScene(doc, fonts).items, box: b };
  }, [sym, fonts]);
  const pad = 150;
  return (
    <svg
      viewBox={`${box.x0 - pad} ${box.y0 - pad} ${box.x1 - box.x0 + 2 * pad} ${box.y1 - box.y0 + 2 * pad}`}
      width={44}
      height={30}
      aria-hidden
    >
      <ScenePrims items={items} fonts={fonts} />
    </svg>
  );
}

export function CatalogPanel({
  store,
  fonts,
  onChoose,
  onShortcuts,
}: {
  store: EditorStore;
  fonts: FontSet;
  /** A tool or a part was chosen: a slid-over panel closes (narrow window, ADR-032). */
  onChoose?: () => void;
  /** Show the window with the editor's keys. */
  onShortcuts: () => void;
}): ReactElement {
  const { tool } = useEditor(store);
  const choose = (t: Tool) => {
    store.setTool(t);
    onChoose?.();
  };
  const [query, setQuery] = useState('');
  const sections = useMemo(() => searchSections(query), [query]);
  const [open, setOpen] = useState(loadOpenSections);
  // A query shows every section it found, folded or not; the stored choice stays.
  const searching = query.trim() !== '';
  const toggle = (id: SectionId) => {
    const next = toggleSection(open, id);
    setOpen(next);
    saveOpenSections(next);
  };
  return (
    <aside className="panel left">
      {/* Tools and the search stay in view; the list of parts scrolls under them. */}
      <div className="panel-head">
        <div className="head-row">
          <h2>{ui.editor.tools}</h2>
          <button
            className="btn btn-quiet btn-small"
            onClick={onShortcuts}
            title={ui.editor.shortcuts.openHint}
            data-testid="shortcuts-open"
          >
            {ui.editor.shortcuts.open}
          </button>
        </div>
        <div className="tools">
          <button
            className={tool.kind === 'select' ? 'active' : ''}
            onClick={() => choose({ kind: 'select' })}
            title={ui.editor.toolTitles.select}
            data-testid="tool-select"
          >
            {ui.editor.toolSelect}
            <kbd>Esc</kbd>
          </button>
          <button
            className={tool.kind === 'wire' ? 'active' : ''}
            onClick={() => choose({ kind: 'wire' })}
            title={ui.editor.toolTitles.wire}
            data-testid="tool-wire"
          >
            {ui.editor.toolWire}
            <kbd>W</kbd>
          </button>
          <button
            className={tool.kind === 'junction' ? 'active' : ''}
            onClick={() => choose({ kind: 'junction' })}
            title={ui.editor.toolTitles.junction}
            data-testid="tool-junction"
          >
            {ui.editor.toolJunction}
            <kbd>J</kbd>
          </button>
          <button
            className={tool.kind === 'text' ? 'active' : ''}
            onClick={() => choose({ kind: 'text' })}
            title={ui.editor.toolTitles.text}
            data-testid="tool-text"
          >
            {ui.editor.toolText}
          </button>
        </div>
        <h2>{ui.editor.catalog}</h2>
        <input
          type="search"
          className="catalog-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={ui.editor.catalogSearch}
          aria-label={ui.editor.catalogSearch}
          data-testid="catalog-search"
        />
      </div>
      {sections.length === 0 && (
        <p className="hint" data-testid="catalog-empty">
          {ui.editor.catalogEmpty}
        </p>
      )}
      {sections.map((section) => {
        const expanded = searching || open.has(section.id);
        return (
          <section key={section.id}>
            <h3>
              <button
                type="button"
                className="catalog-section"
                aria-expanded={expanded}
                disabled={searching}
                onClick={() => toggle(section.id)}
                data-testid={`catalog-section-${section.id}`}
              >
                <span className="arrow" aria-hidden>
                  ▸
                </span>
                <span className="title">{ui.editor.catalogSections[section.id]}</span>
                <span className="count" aria-hidden>
                  {section.entries.length}
                </span>
              </button>
            </h3>
            {expanded && (
              <ul className="catalog">
                {section.entries.map((s) => (
                  <li key={s.id}>
                    <button
                      className={
                        tool.kind === 'place' &&
                        (isElementSet(s)
                          ? tool.set === s.id
                          : tool.set === undefined && tool.symbol === s.id)
                          ? 'active'
                          : ''
                      }
                      onClick={() =>
                        choose(
                          isElementSet(s)
                            ? {
                                kind: 'place',
                                symbol: s.elements[0]?.sym.id ?? '',
                                set: s.id,
                                rotation: 0,
                                mirror: false,
                              }
                            : { kind: 'place', symbol: s.id, rotation: 0, mirror: false },
                        )
                      }
                      title={isElementSet(s) ? s.name.lv : (s.defaultValue ?? s.name.lv)}
                      data-testid={`catalog-${s.id}`}
                    >
                      <SymbolIcon sym={s} fonts={fonts} />
                      <span>{s.name.ru}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </aside>
  );
}
