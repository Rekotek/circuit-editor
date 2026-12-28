import { z } from 'zod';
import type { Point } from '../units/index.ts';
import { DEFAULT_PART_SCALE, PART_SCALES } from './part-size.ts';
import { DEFAULT_LINE_STYLE, STROKE_ROLES, type StrokeRole } from './style.ts';
import { symbolSchema } from './symbol.ts';

/**
 * The document (SPEC §6, "Модель"). Plain immutable data: commands return a new document,
 * never mutate one. Lengths are integers in hundredths of a mm, Y down (ADR-002).
 */

export const DOC_SCHEMA_VERSION = 5;

const coord = z.int();
const point = z.object({ x: coord, y: coord });

const wireEnd = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pin'), part: z.string(), pin: z.string() }),
  z.object({ kind: z.literal('node'), node: z.string() }),
  z.object({ kind: z.literal('free'), at: point }),
]);

const part = z.object({
  id: z.string().min(1),
  symbol: z.string().min(1),
  x: coord,
  y: coord,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  mirror: z.boolean(),
  /** null for symbols without a prefix (ground): no designator, not part of the uniqueness check. */
  designator: z.string().nullable(),
  value: z.string(),
  /**
   * Label offsets set by dragging, in the symbol's own frame: added to the symbol's label anchor,
   * so the label moves with the anchor when the part turns (SPEC §2.3).
   */
  labels: z.object({ designator: point, value: point }),
});

const textBlock = z.object({
  id: z.string().min(1),
  x: coord,
  y: coord,
  w: z.int().positive(),
  h: z.int().positive(),
  text: z.string(),
  /** Formatting of the whole block (ADR-025). */
  align: z.enum(['left', 'center', 'right']),
  bold: z.boolean(),
  italic: z.boolean(),
});

/** A hand-written row of the parts list: a note or an item that is not on the schematic. */
const bomRow = z.object({ id: z.string().min(1), name: z.string(), value: z.string() });

const wire = z.object({
  id: z.string().min(1),
  a: wireEnd,
  b: wireEnd,
  /** Corner points between the two ends. */
  bends: z.array(point),
});

const junctionNode = z.object({ id: z.string().min(1), at: point });

const roles = z.object(
  Object.fromEntries(STROKE_ROLES.map((r) => [r, z.number().positive()])) as Record<
    StrokeRole,
    z.ZodNumber
  >,
);

export const documentSchema = z.object({
  schema: z.literal(DOC_SCHEMA_VERSION),
  title: z.string(),
  subtitle: z.string(),
  lang: z.enum(['ru', 'lv']),
  page: z.object({
    format: z.enum(['A4', 'A5']),
    orientation: z.enum(['portrait', 'landscape']),
    margin: z.int().nonnegative(),
  }),
  style: z.object({
    base: z.int().positive(),
    roles,
    junction: z.number().positive(),
    /** Part size, % (ADR-031): chips and modules keep theirs. */
    partScale: z.union(PART_SCALES.map((v) => z.literal(v))),
  }),
  /** Em sizes, hundredths of a mm: part labels and teaching text (SPEC §4). */
  text: z.object({ labelSize: z.int().positive(), textSize: z.int().positive() }),
  /** Snapshots of every symbol definition the document uses, by symbol id. */
  symbols: z.record(z.string(), symbolSchema),
  parts: z.array(part),
  wires: z.array(wire),
  nodes: z.array(junctionNode),
  texts: z.array(textBlock),
  /** The "Компоненты и номиналы" block; its height follows the content. */
  bom: z.object({
    visible: z.boolean(),
    x: coord,
    y: coord,
    w: z.int().positive(),
    manual: z.array(bomRow),
    /**
     * Row order set by hand (ADR-034): row keys (`p:<part id>`, `r:<row id>`), see `bomLines`.
     * Empty: parts by prefix and number, then the manual rows. Keys of deleted rows may stay:
     * an undone delete puts the row back in its place.
     */
    order: z.array(z.string()),
  }),
});

export type Doc = z.infer<typeof documentSchema>;
export type Part = Doc['parts'][number];
export type Wire = Doc['wires'][number];
export type WireEnd = Wire['a'];
export type JunctionNode = Doc['nodes'][number];
export type PageSetup = Doc['page'];
export type TextBlock = Doc['texts'][number];
export type BomRow = Doc['bom']['manual'][number];

export const DEFAULT_FONT_SIZE = 350;
export const MIN_FONT_SIZE = 200;
export const MAX_FONT_SIZE = 800;
export const NO_LABEL_OFFSETS: Part['labels'] = {
  designator: { x: 0, y: 0 },
  value: { x: 0, y: 0 },
};
export type { Point };

export function newDocument(): Doc {
  return {
    schema: DOC_SCHEMA_VERSION,
    title: 'Без названия',
    subtitle: '',
    lang: 'ru',
    page: { format: 'A5', orientation: 'landscape', margin: 1000 },
    style: {
      base: DEFAULT_LINE_STYLE.base,
      roles: { ...DEFAULT_LINE_STYLE.roles },
      junction: DEFAULT_LINE_STYLE.junction,
      partScale: DEFAULT_PART_SCALE,
    },
    text: { labelSize: DEFAULT_FONT_SIZE, textSize: DEFAULT_FONT_SIZE },
    symbols: {},
    parts: [],
    wires: [],
    nodes: [],
    texts: [],
    bom: { visible: false, x: 1000, y: 10000, w: 6000, manual: [], order: [] },
  };
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null;

/** 1 → 2: subtitle, font sizes, label offsets, text blocks, the parts list. */
function migrate1to2(doc: Json): Json {
  const fresh = newDocument();
  const parts = Array.isArray(doc.parts) ? (doc.parts as unknown[]) : [];
  return {
    ...doc,
    schema: 2,
    subtitle: '',
    text: fresh.text,
    parts: parts.map((p) => (isObject(p) ? { ...p, labels: NO_LABEL_OFFSETS } : p)),
    texts: [],
    bom: fresh.bom,
  };
}

/** Plain text block formatting: what every block had before ADR-025. */
export const PLAIN_TEXT = { align: 'left', bold: false, italic: false } as const;

/** 2 → 3: alignment, bold and italic of text blocks (ADR-025). */
function migrate2to3(doc: Json): Json {
  const texts = Array.isArray(doc.texts) ? (doc.texts as unknown[]) : [];
  return {
    ...doc,
    schema: 3,
    texts: texts.map((t) => (isObject(t) ? { ...t, ...PLAIN_TEXT } : t)),
  };
}

/** 3 → 4: part size (ADR-031); parts keep the size they were drawn at. */
function migrate3to4(doc: Json): Json {
  const style = isObject(doc.style) ? doc.style : {};
  return { ...doc, schema: 4, style: { ...style, partScale: DEFAULT_PART_SCALE } };
}

/** 4 → 5: the parts list keeps the sorted order until rows are dragged (ADR-034). */
function migrate4to5(doc: Json): Json {
  const bom = isObject(doc.bom) ? doc.bom : {};
  return { ...doc, schema: 5, bom: { ...bom, order: [] } };
}

/** Migrations by source version, applied in a chain up to DOC_SCHEMA_VERSION (SPEC §6, «Обмен»). */
const MIGRATIONS: Record<number, (doc: Json) => Json> = {
  1: migrate1to2,
  2: migrate2to3,
  3: migrate3to4,
  4: migrate4to5,
};

/**
 * Validate stored or imported JSON, migrating older schema versions first.
 * Throws when it is not a document or its version is unknown.
 */
export function parseDocument(json: unknown): Doc {
  let doc = json;
  while (isObject(doc) && typeof doc.schema === 'number' && doc.schema < DOC_SCHEMA_VERSION) {
    const step = MIGRATIONS[doc.schema];
    if (!step) break;
    doc = step(doc);
  }
  return documentSchema.parse(doc);
}
