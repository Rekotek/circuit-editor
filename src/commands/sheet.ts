import {
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  type BomRow,
  type Doc,
  type TextBlock,
} from '../model/document.ts';
import { bomLines } from '../model/bom.ts';
import { isHmm, type Point } from '../units/index.ts';
import { CommandError, type Command } from './commands.ts';

/** Teaching layout (SPEC §3): title, language, fonts, text blocks, the parts list, label offsets. */

/** The title is required: it is the document's name in the list of schematics. */
export function setTitle(text: string): Command {
  return (doc) => {
    const title = text.trim();
    if (title === '') throw new CommandError('title-empty', 'Title is empty');
    return title === doc.title ? doc : { ...doc, title };
  };
}

export function setSubtitle(text: string): Command {
  return (doc) => (text.trim() === doc.subtitle ? doc : { ...doc, subtitle: text.trim() });
}

export function setLang(lang: Doc['lang']): Command {
  return (doc) => ({ ...doc, lang });
}

/** Em sizes of part labels and of teaching text, hundredths of a mm (2–8 mm). */
export function setFontSizes(sizes: Partial<Doc['text']>): Command {
  return (doc) => {
    const text = { ...doc.text, ...sizes };
    for (const v of [text.labelSize, text.textSize]) {
      if (!isHmm(v) || v < MIN_FONT_SIZE || v > MAX_FONT_SIZE)
        throw new CommandError('bad-value', 'Font size out of range');
    }
    return { ...doc, text };
  };
}

/** Offset of a part label from its anchor, in the symbol's frame (set by dragging the label). */
export function setLabelOffset(
  partId: string,
  which: 'designator' | 'value',
  offset: Point,
): Command {
  return (doc) => {
    if (!isHmm(offset.x) || !isHmm(offset.y))
      throw new CommandError('bad-value', 'Offset must be integer');
    if (!doc.parts.some((p) => p.id === partId))
      throw new CommandError('not-found', `Part ${partId} not found`);
    return {
      ...doc,
      parts: doc.parts.map((p) =>
        p.id === partId ? { ...p, labels: { ...p.labels, [which]: offset } } : p,
      ),
    };
  };
}

export const MIN_TEXT_SIZE = 500;

function checkBlock(t: TextBlock): void {
  if (![t.x, t.y, t.w, t.h].every(isHmm) || t.w < MIN_TEXT_SIZE || t.h < MIN_TEXT_SIZE)
    throw new CommandError('bad-value', 'Bad text block geometry');
}

export function addText(block: TextBlock): Command {
  return (doc) => {
    checkBlock(block);
    if (doc.texts.some((t) => t.id === block.id))
      throw new CommandError('bad-value', 'Duplicate text block id');
    return { ...doc, texts: [...doc.texts, block] };
  };
}

export function updateText(id: string, patch: Partial<Omit<TextBlock, 'id'>>): Command {
  return (doc) => {
    const old = doc.texts.find((t) => t.id === id);
    if (!old) throw new CommandError('not-found', `Text block ${id} not found`);
    const block = { ...old, ...patch };
    checkBlock(block);
    return { ...doc, texts: doc.texts.map((t) => (t.id === id ? block : t)) };
  };
}

export function setBom(patch: Partial<Omit<Doc['bom'], 'manual' | 'order'>>): Command {
  return (doc) => {
    const bom = { ...doc.bom, ...patch };
    if (![bom.x, bom.y, bom.w].every(isHmm) || bom.w < MIN_TEXT_SIZE)
      throw new CommandError('bad-value', 'Bad parts list geometry');
    return { ...doc, bom };
  };
}

export function addBomRow(row: BomRow): Command {
  return (doc) => {
    if (doc.bom.manual.some((r) => r.id === row.id))
      throw new CommandError('bad-value', 'Duplicate row id');
    return { ...doc, bom: { ...doc.bom, manual: [...doc.bom.manual, row] } };
  };
}

export function updateBomRow(id: string, patch: Partial<Omit<BomRow, 'id'>>): Command {
  return (doc) => {
    if (!doc.bom.manual.some((r) => r.id === id))
      throw new CommandError('not-found', `Row ${id} not found`);
    return {
      ...doc,
      bom: {
        ...doc.bom,
        manual: doc.bom.manual.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      },
    };
  };
}

export function deleteBomRow(id: string): Command {
  return (doc) => {
    if (!doc.bom.manual.some((r) => r.id === id))
      throw new CommandError('not-found', `Row ${id} not found`);
    return { ...doc, bom: { ...doc.bom, manual: doc.bom.manual.filter((r) => r.id !== id) } };
  };
}

/**
 * Drag a row of the parts list to position `to` of the current rows (ADR-034). Stores the whole
 * order, so the rows keep it until "sort again"; keys of deleted rows are dropped here.
 */
export function moveBomLine(key: string, to: number): Command {
  return (doc) => {
    const lines = bomLines(doc);
    const from = lines.findIndex((l) => l.key === key);
    if (from < 0) throw new CommandError('not-found', `Row ${key} not found`);
    if (!Number.isInteger(to) || to < 0 || to >= lines.length)
      throw new CommandError('bad-value', 'Bad row position');
    if (from === to) return doc;
    const [moved] = lines.splice(from, 1);
    if (moved) lines.splice(to, 0, moved);
    // Every element of a chip package: the row keeps its place when one of them is deleted.
    return { ...doc, bom: { ...doc.bom, order: lines.flatMap((l) => l.keys) } };
  };
}

/** Back to the default order: parts by prefix and number, then the manual rows. */
export function sortBom(): Command {
  return (doc) => (doc.bom.order.length === 0 ? doc : { ...doc, bom: { ...doc.bom, order: [] } });
}
