import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import { ALL_SYMBOLS, elementsLike } from '../../catalog/index.ts';
import { outdatedSymbols, planSymbolUpdate, type Latest } from '../../commands/update-symbols.ts';
import {
  mirrorPart,
  rotatePart,
  setBase,
  setPartScale,
  setDesignator,
  setPage,
  setValue,
  type Command,
} from '../../commands/commands.ts';
import {
  addBomRow,
  deleteBomRow,
  moveBomLine,
  setBom,
  setFontSizes,
  setLang,
  setSubtitle,
  setTitle,
  sortBom,
  updateBomRow,
  updateText,
} from '../../commands/sheet.ts';
import { renumberParts } from '../../commands/renumber.ts';
import { isEnter } from '../../editor/keys.ts';
import { MAX_TITLE_LENGTH } from '../../storage/contract.ts';
import type { EditorStore } from '../../editor/store.ts';
import { bomLines } from '../../model/bom.ts';
import { PART_SCALES, type PartScale } from '../../model/part-size.ts';
import {
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  type Doc,
  type Part,
  type TextBlock,
} from '../../model/document.ts';
import { ui } from '../strings.ts';
import { MmField, TextField } from './fields.tsx';
import { WithHelp } from './Help.tsx';
import { loadSheetStyleOpen, saveSheetStyleOpen } from './sheet-style-open.ts';
import { ThemeField } from './ThemeField.tsx';
import type { DocTheme } from './use-doc-theme.ts';
import { useEditor } from './use-editor.ts';

const SYMBOLS = ['Ω', 'µ', '±'] as const;
let rowCounter = 0;
const newRowId = (): string => `row-${Date.now().toString(36)}-${++rowCounter}`;

/** A field's `onPreview`: each value typed shows on the sheet through the same command. */
const live =
  <T,>(store: EditorStore, cmd: (v: T) => Command) =>
  (v: T | null): void =>
    store.preview(v === null ? null : cmd(v));

function SheetProps({
  store,
  doc,
  theme,
}: {
  store: EditorStore;
  doc: Doc;
  theme: DocTheme;
}): ReactElement {
  const { message } = useEditor(store);
  const titleError = message?.code === 'title-empty';
  const [styleOpen, setStyleOpen] = useState(loadSheetStyleOpen);
  const toggleStyle = () => {
    // A field being edited commits on blur before it goes, even if the press took no focus.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.tagName === 'INPUT') active.blur();
    setStyleOpen(!styleOpen);
    saveSheetStyleOpen(!styleOpen);
  };
  return (
    <>
      <section>
        <h2>{ui.editor.card}</h2>
        {/* First thing in the panel: at its bottom the author did not notice it (2026-11-27). */}
        <SymbolUpdate store={store} doc={doc} />
        <label>
          {ui.editor.title}
          <TextField
            value={doc.title}
            onCommit={(t) => store.run(setTitle(t))}
            onPreview={live(store, setTitle)}
            invalid={titleError}
            maxLength={MAX_TITLE_LENGTH}
            testId="title-input"
          />
        </label>
        {titleError && (
          <p className="error" role="alert">
            {ui.editor.errors['title-empty']}
          </p>
        )}
        <label>
          {ui.editor.subtitle}
          <TextField
            value={doc.subtitle}
            onCommit={(t) => store.run(setSubtitle(t))}
            onPreview={live(store, setSubtitle)}
            maxLength={MAX_TITLE_LENGTH}
            testId="subtitle-input"
          />
        </label>
        <ThemeField theme={theme} />
        <label>
          {ui.editor.lang}
          <select
            value={doc.lang}
            onChange={(e) => store.run(setLang(e.target.value as Doc['lang']))}
            data-testid="lang-select"
          >
            <option value="ru">{ui.editor.langRu}</option>
            <option value="lv">{ui.editor.langLv}</option>
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={doc.bom.visible}
            onChange={(e) => store.run(setBom({ visible: e.target.checked }))}
            data-testid="bom-visible"
          />
          {ui.editor.bomShow}
        </label>
        <WithHelp text={ui.editor.renumberHint} about={ui.editor.renumber} testId="renumber-help">
          <button onClick={() => store.run(renumberParts())} data-testid="renumber">
            {ui.editor.renumber}
          </button>
        </WithHelp>
      </section>
      <section>
        <h2>{ui.editor.sheet}</h2>
        <div className="pair">
          <label>
            {ui.editor.format}
            <select
              value={doc.page.format}
              onChange={(e) =>
                store.run(setPage({ ...doc.page, format: e.target.value as 'A4' | 'A5' }))
              }
              data-testid="page-format"
            >
              <option value="A5">A5</option>
              <option value="A4">A4</option>
            </select>
          </label>
          <label>
            {ui.editor.orientation}
            <select
              value={doc.page.orientation}
              onChange={(e) =>
                store.run(
                  setPage({ ...doc.page, orientation: e.target.value as 'portrait' | 'landscape' }),
                )
              }
              data-testid="page-orientation"
            >
              <option value="landscape">{ui.editor.landscape}</option>
              <option value="portrait">{ui.editor.portrait}</option>
            </select>
          </label>
        </div>
        <label>
          {ui.editor.margin}
          <MmField
            value={doc.page.margin}
            min={0}
            max={3000}
            step={100}
            digits={0}
            onCommit={(margin) => store.run(setPage({ ...doc.page, margin }))}
            onPreview={live(store, (margin: number) => setPage({ ...doc.page, margin }))}
            testId="margin-input"
          />
        </label>
      </section>
      <section>
        <h2>
          <button
            type="button"
            className="fold"
            aria-expanded={styleOpen}
            onClick={toggleStyle}
            data-testid="sheet-style"
          >
            <span className="arrow" aria-hidden>
              ▸
            </span>
            {ui.editor.style}
          </button>
        </h2>
        {styleOpen && (
          <>
            <WithHelp text={ui.editor.baseHint} about={ui.editor.base} testId="base-help">
              <label>
                {ui.editor.base}
                <MmField
                  value={doc.style.base}
                  min={5}
                  max={200}
                  step={5}
                  digits={2}
                  onCommit={(v) => store.run(setBase(v))}
                  onPreview={live(store, setBase)}
                  testId="base-input"
                />
              </label>
            </WithHelp>
            <WithHelp
              text={ui.editor.partScaleHint}
              about={ui.editor.partScale}
              testId="part-scale-help"
            >
              <label>
                {ui.editor.partScale}
                <select
                  value={doc.style.partScale}
                  onChange={(e) => store.run(setPartScale(Number(e.target.value) as PartScale))}
                  data-testid="part-scale"
                >
                  {PART_SCALES.map((s) => (
                    <option key={s} value={s}>
                      {s} %
                    </option>
                  ))}
                </select>
              </label>
            </WithHelp>
            <label>
              {ui.editor.labelSize}
              <MmField
                value={doc.text.labelSize}
                min={MIN_FONT_SIZE}
                max={MAX_FONT_SIZE}
                step={50}
                onCommit={(labelSize) => store.run(setFontSizes({ labelSize }))}
                onPreview={live(store, (labelSize: number) => setFontSizes({ labelSize }))}
                testId="label-size-input"
              />
            </label>
            <label>
              {ui.editor.textSize}
              <MmField
                value={doc.text.textSize}
                min={MIN_FONT_SIZE}
                max={MAX_FONT_SIZE}
                step={50}
                onCommit={(textSize) => store.run(setFontSizes({ textSize }))}
                onPreview={live(store, (textSize: number) => setFontSizes({ textSize }))}
                testId="text-size-input"
              />
            </label>
          </>
        )}
      </section>
    </>
  );
}

const latest: Latest = (id) => ALL_SYMBOLS.find((s) => s.id === id);

/** Old snapshots in the document: one button brings them to the catalog's versions. */
function SymbolUpdate({ store, doc }: { store: EditorStore; doc: Doc }): ReactElement | null {
  const [kept, setKept] = useState<string[]>([]);
  const outdated = outdatedSymbols(doc, latest);
  const name = (id: string) => doc.symbols[id]?.name.ru ?? id;
  if (outdated.length === 0 && kept.length === 0) return null;
  const update = () => {
    const plan = planSymbolUpdate(doc, latest);
    setKept(plan.kept);
    if (plan.updated.length > 0) store.run(() => plan.doc);
  };
  const waiting = outdated.filter((id) => !kept.includes(id));
  return (
    <div className="symbol-update">
      {waiting.length > 0 && (
        <>
          <p className="hint">{ui.editor.symbolsOutdated(waiting.map(name))}</p>
          <button className="btn" onClick={update} data-testid="update-symbols">
            {ui.editor.updateSymbols}
          </button>
        </>
      )}
      {kept.length > 0 && (
        <p className="hint" data-testid="symbols-kept">
          {ui.editor.symbolsKept(kept.map(name))}
        </p>
      )}
    </div>
  );
}

function PartProps({ store, part }: { store: EditorStore; part: Part }): ReactElement {
  const [des, setDes] = useState(part.designator ?? '');
  const [val, setVal] = useState(part.value);
  const [seen, setSeen] = useState(part);
  const valueInput = useRef<HTMLInputElement>(null);
  if (seen !== part) {
    setSeen(part);
    setDes(part.designator ?? '');
    setVal(part.value);
  }
  const { message, doc } = useEditor(store);
  const sym = doc.symbols[part.symbol];
  const isNetLabel = sym?.netFromValue === true;
  const renameTo = (d: string) => setDesignator(part.id, d, sym ? elementsLike(sym) : []);
  const commitDes = () => {
    if (part.designator !== null && des !== part.designator) store.run(renameTo(des));
    store.preview(null);
  };
  const commitVal = (text = val) => {
    if (text !== part.value) store.run(setValue(part.id, text));
    store.preview(null);
  };
  const insert = (c: string) => {
    const el = valueInput.current;
    const start = el?.selectionStart ?? val.length;
    const end = el?.selectionEnd ?? val.length;
    const next = val.slice(0, start) + c + val.slice(end);
    setVal(next);
    commitVal(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + c.length, start + c.length);
    });
  };
  const desError =
    message?.code === 'designator-taken' ||
    message?.code === 'designator-empty' ||
    message?.code === 'designator-format' ||
    message?.code === 'designator-pins';
  return (
    <section>
      <h2>{doc.symbols[part.symbol]?.name.ru ?? ui.editor.part}</h2>
      {part.designator !== null && (
        <label>
          {ui.editor.designator}
          <input
            value={des}
            onChange={(e) => {
              setDes(e.target.value);
              store.preview(renameTo(e.target.value));
            }}
            onBlur={commitDes}
            onKeyDown={(e) => isEnter(e.code) && commitDes()}
            aria-invalid={desError}
            data-testid="designator-input"
          />
        </label>
      )}
      {desError && (
        <p className="error" role="alert">
          {ui.editor.errors[message.code]}
        </p>
      )}
      {sym?.unit && (
        <p className="hint">
          {ui.editor.elementHint(elementsLike(sym).map((s) => s.unit?.n ?? 0))}
        </p>
      )}
      <label>
        {isNetLabel ? ui.editor.netName : ui.editor.value}
        <input
          ref={valueInput}
          value={val}
          onChange={(e) => {
            setVal(e.target.value);
            store.preview(setValue(part.id, e.target.value));
          }}
          onBlur={() => commitVal()}
          onKeyDown={(e) => isEnter(e.code) && commitVal()}
          data-testid="value-input"
        />
      </label>
      {isNetLabel ? (
        <p className="hint">{ui.editor.netNameHint}</p>
      ) : (
        <div className="row">
          {SYMBOLS.map((c) => (
            <button
              key={c}
              title={ui.editor.insert(c)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(c)}
              data-testid={`insert-${c}`}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="column">
        <button onClick={() => store.run(rotatePart(part.id))}>{ui.editor.rotate}</button>
        <button onClick={() => store.run(mirrorPart(part.id, 'x'))}>{ui.editor.mirrorX}</button>
        <button onClick={() => store.run(mirrorPart(part.id, 'y'))}>{ui.editor.mirrorY}</button>
        <GroupButtons store={store} />
      </div>
    </section>
  );
}

function GroupButtons({ store }: { store: EditorStore }): ReactElement {
  return (
    <>
      <button onClick={() => store.duplicate()} title={ui.editor.duplicate} data-testid="duplicate">
        {ui.editor.duplicate}
      </button>
      <button onClick={() => store.deleteSelected()} data-testid="delete">
        {ui.editor.delete}
      </button>
    </>
  );
}

const ALIGNS: readonly { align: TextBlock['align']; title: string; lines: readonly number[] }[] = [
  { align: 'left', title: ui.editor.alignLeft, lines: [0, 0, 0] },
  { align: 'center', title: ui.editor.alignCenter, lines: [2, 0, 2] },
  { align: 'right', title: ui.editor.alignRight, lines: [4, 0, 4] },
];

/** Three lines of an alignment icon: offsets of the short lines from the left, px. */
function AlignIcon({ lines }: { lines: readonly number[] }): ReactElement {
  return (
    <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
      {lines.map((x, i) => (
        <line
          key={i}
          x1={x}
          x2={x + (i === 1 ? 14 : 10)}
          y1={2 + i * 4}
          y2={2 + i * 4}
          stroke="currentColor"
          strokeWidth="1.5"
        />
      ))}
    </svg>
  );
}

/** Bold, italic and alignment of the whole block (ADR-025): each button is one history step. */
function TextFormat({ store, block }: { store: EditorStore; block: TextBlock }): ReactElement {
  const toggle = (
    key: 'bold' | 'italic',
    title: string,
    label: string,
    style: CSSProperties,
  ): ReactElement => (
    <button
      title={title}
      aria-label={title}
      aria-pressed={block[key]}
      className={block[key] ? 'active' : ''}
      onClick={() => store.run(updateText(block.id, { [key]: !block[key] }))}
      data-testid={`text-${key}`}
    >
      <span style={style}>{label}</span>
    </button>
  );
  return (
    <div className="row" role="group" aria-label={ui.editor.textFormat}>
      {toggle('bold', ui.editor.bold, 'Ж', { fontWeight: 700 })}
      {toggle('italic', ui.editor.italic, 'К', { fontStyle: 'italic' })}
      {ALIGNS.map((a) => (
        <button
          key={a.align}
          title={a.title}
          aria-label={a.title}
          aria-pressed={block.align === a.align}
          className={block.align === a.align ? 'active' : ''}
          onClick={() =>
            block.align !== a.align && store.run(updateText(block.id, { align: a.align }))
          }
          data-testid={`text-align-${a.align}`}
        >
          <AlignIcon lines={a.lines} />
        </button>
      ))}
    </div>
  );
}

function TextProps({
  store,
  block,
  overflow,
}: {
  store: EditorStore;
  block: TextBlock;
  overflow: boolean;
}): ReactElement {
  return (
    <section>
      <h2>{ui.editor.textBlock}</h2>
      <label>
        {ui.editor.text}
        <TextField
          multiline
          value={block.text}
          onCommit={(text) => store.run(updateText(block.id, { text }))}
          onPreview={live(store, (text: string) => updateText(block.id, { text }))}
          testId="text-input"
        />
      </label>
      <TextFormat store={store} block={block} />
      {overflow && (
        <p className="error" role="alert" data-testid="overflow-message">
          {ui.editor.textOverflow}
        </p>
      )}
      <div className="column">
        <GroupButtons store={store} />
      </div>
    </section>
  );
}

/** A row being dragged by its handle: where it was and where it would land. */
interface RowDrag {
  readonly key: string;
  readonly pointer: number;
  readonly from: number;
  readonly to: number;
  /** Vertical middles of the rows when the drag started, px from the top of the list. */
  readonly middles: readonly number[];
  /** The document the drag started on. */
  readonly doc: Doc;
}

/**
 * The rows of the parts list in the order they print (ADR-034). A row is dragged by its handle
 * with pointer events (mouse and iPad); it moves under the pointer locally, and one command on
 * release makes one history step.
 */
function BomRows({ store, doc }: { store: EditorStore; doc: Doc }): ReactElement {
  const lines = bomLines(doc);
  const list = useRef<HTMLDivElement>(null);
  const [held, setDrag] = useState<RowDrag | null>(null);
  // A change of the document meanwhile (undo with the button held) ends the drag.
  const drag = held?.doc === doc ? held : null;
  const shown = drag ? moved(lines, drag.from, drag.to) : lines;

  // Window listeners, not the handle's: a row moved down re-inserts the handle's own node,
  // which drops its pointer capture and its events.
  useEffect(() => {
    if (!drag) return;
    const target = (y: number): number => {
      // Count the other rows whose middle the pointer has passed (list coordinates: the panel
      // may scroll meanwhile).
      const top = list.current?.getBoundingClientRect().top ?? 0;
      const above = drag.middles.filter((m, i) => i !== drag.from && m < y - top).length;
      return Math.min(above, drag.middles.length - 1);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointer) return;
      const to = target(e.clientY);
      if (to !== drag.to) setDrag({ ...drag, to });
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointer) return;
      setDrag(null);
      // The release point decides: a fast drag may bring few moves before it.
      const to = target(e.clientY);
      if (e.type === 'pointerup' && to !== drag.from) store.run(moveBomLine(drag.key, to));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [drag, store]);

  const start = (e: ReactPointerEvent, key: string, from: number) => {
    if (e.button !== 0 || !list.current) return;
    e.preventDefault();
    const top = list.current.getBoundingClientRect().top;
    const middles = [...list.current.querySelectorAll<HTMLElement>('.bom-row')].map((el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2 - top;
    });
    setDrag({ key, pointer: e.pointerId, from, to: from, middles, doc });
  };

  return (
    <div className="bom-rows" ref={list} data-testid="bom-rows">
      {shown.map((l) => (
        <div
          className={`bom-row${drag?.key === l.key ? ' dragging' : ''}`}
          key={l.key}
          data-testid="bom-row"
        >
          <span
            className="bom-handle"
            title={ui.editor.bomDrag}
            aria-label={ui.editor.bomDrag}
            onPointerDown={(e) => start(e, l.key, lines.indexOf(l))}
            data-testid={`bom-handle-${l.part === null ? 'row' : l.name}`}
          >
            ⋮⋮
          </span>
          {l.row === null ? (
            <>
              <span>{l.name}</span>
              <TextField
                value={l.value}
                // The same command as the value field of the part: one change, one history step.
                onCommit={(text) => store.run(setValue(l.part ?? '', text))}
                onPreview={live(store, (text: string) => setValue(l.part ?? '', text))}
                testId={`bom-value-${l.name}`}
              />
              <span />
            </>
          ) : (
            <ManualRow store={store} id={l.row} name={l.name} value={l.value} />
          )}
        </div>
      ))}
    </div>
  );
}

function ManualRow({
  store,
  id,
  name,
  value,
}: {
  store: EditorStore;
  id: string;
  name: string;
  value: string;
}): ReactElement {
  return (
    <>
      <TextField
        value={name}
        placeholder={ui.editor.bomRowName}
        onCommit={(text) => store.run(updateBomRow(id, { name: text }))}
        onPreview={live(store, (text: string) => updateBomRow(id, { name: text }))}
        testId="bom-row-name"
      />
      <TextField
        value={value}
        placeholder={ui.editor.bomRowValue}
        onCommit={(text) => store.run(updateBomRow(id, { value: text }))}
        onPreview={live(store, (text: string) => updateBomRow(id, { value: text }))}
        testId="bom-row-value"
      />
      <button onClick={() => store.run(deleteBomRow(id))} title={ui.editor.delete}>
        ×
      </button>
    </>
  );
}

function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const out = [...items];
  const [x] = out.splice(from, 1);
  if (x !== undefined) out.splice(to, 0, x);
  return out;
}

function BomProps({ store, doc }: { store: EditorStore; doc: Doc }): ReactElement {
  return (
    <section>
      <h2>{ui.editor.bom}</h2>
      <label>
        {ui.editor.bomWidth}
        <MmField
          value={doc.bom.w}
          min={500}
          max={20000}
          step={250}
          onCommit={(w) => store.run(setBom({ w }))}
          onPreview={live(store, (w: number) => setBom({ w }))}
          testId="bom-width"
        />
      </label>
      <BomRows store={store} doc={doc} />
      <div className="column">
        <button
          onClick={() => store.run(addBomRow({ id: newRowId(), name: '', value: '' }))}
          data-testid="bom-add-row"
        >
          {ui.editor.bomAddRow}
        </button>
        {doc.bom.order.length > 0 && (
          <button onClick={() => store.run(sortBom())} data-testid="bom-sort">
            {ui.editor.bomSort}
          </button>
        )}
        <button onClick={() => store.deleteSelected()} data-testid="bom-hide">
          {ui.editor.bomHide}
        </button>
      </div>
    </section>
  );
}

export function PropertiesPanel({
  store,
  theme,
}: {
  store: EditorStore;
  theme: DocTheme;
}): ReactElement {
  const st = useEditor(store);
  // Fields show and compare against the committed document: the one on screen may be a field's
  // preview (or a drag), and a field must not reset its own text while it is being typed.
  const doc = store.committedDoc;
  const sel = st.selection;
  const only = sel.length === 1 ? sel[0] : undefined;
  const part = only?.kind === 'part' ? doc.parts.find((p) => p.id === only.id) : undefined;
  const block = only?.kind === 'text' ? doc.texts.find((t) => t.id === only.id) : undefined;
  let body: ReactElement;
  if (part) body = <PartProps key={part.id} store={store} part={part} />;
  else if (block) {
    const overflow = store.layout(st.doc)?.overflowing.includes(block.id) ?? false;
    body = <TextProps key={block.id} store={store} block={block} overflow={overflow} />;
  } else if (only?.kind === 'bom') body = <BomProps store={store} doc={doc} />;
  else if (only?.kind === 'wire') {
    body = (
      <section>
        <h2>{ui.editor.wire}</h2>
        <div className="column">
          <GroupButtons store={store} />
        </div>
      </section>
    );
  } else if (sel.length > 1) {
    body = (
      <section>
        <h2 data-testid="group-count">{ui.editor.group(sel.length)}</h2>
        <p className="hint">{ui.editor.groupHint}</p>
        <div className="column">
          <GroupButtons store={store} />
        </div>
      </section>
    );
  } else body = <SheetProps store={store} doc={doc} theme={theme} />;
  return (
    <aside className="panel right" data-testid="properties">
      <h2>{ui.editor.properties}</h2>
      {body}
    </aside>
  );
}
