import type { Doc, Part } from './document.ts';
import type { SymbolDef } from './symbol.ts';

/**
 * Designators (ADR-012, ADR-018). An element of a multi-element IC is `DD1.2`: package `DD1`,
 * element 2. A package number belongs to the whole package: `DD1` is taken while any `DD1.k` is.
 */

const ELEMENT = /^([A-Z]+\d+)\.(\d+)$/;

/** `DD1.2` → package DD1, element 2; `R1` → package R1, no element. */
export function splitDesignator(d: string): { pkg: string; n: number | null } {
  const m = ELEMENT.exec(d);
  return m ? { pkg: m[1] ?? d, n: Number(m[2]) } : { pkg: d, n: null };
}

/** ADR-012: the smallest free number for the prefix among the used designators (R1, R2, R4 → R3). */
export function nextFree(used: ReadonlySet<string | null>, prefix: string): string {
  const taken = new Set([...used].flatMap((d) => (d === null ? [] : [splitDesignator(d).pkg])));
  for (let n = 1; ; n++) if (!taken.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

export function nextDesignator(doc: Doc, prefix: string): string {
  return nextFree(new Set(doc.parts.map((p) => p.designator)), prefix);
}

/**
 * A plain designator is free when no other part has it and no package of elements uses it as
 * its number (and the other way round: `DD1.1` is not free while a plain part is `DD1`).
 */
export function isDesignatorFree(doc: Doc, designator: string, exceptPart?: string): boolean {
  const mine = splitDesignator(designator);
  return !doc.parts.some((p) => {
    if (p.id === exceptPart || p.designator === null) return false;
    if (p.designator === designator) return true;
    const other = splitDesignator(p.designator);
    return other.pkg === mine.pkg && (other.n === null) !== (mine.n === null);
  });
}

/** The parts of package `pkg` that are elements of a chip, with their element info. */
function packageParts(doc: Doc, pkg: string, exceptPart?: string): Part[] {
  return doc.parts.filter(
    (p) =>
      p.id !== exceptPart &&
      p.designator !== null &&
      splitDesignator(p.designator).pkg === pkg &&
      doc.symbols[p.symbol]?.unit !== undefined,
  );
}

/** Chip of a package of elements; undefined when nothing of it is placed. */
export function packageChip(doc: Doc, pkg: string, exceptPart?: string): string | undefined {
  const p = packageParts(doc, pkg, exceptPart)[0];
  return p ? doc.symbols[p.symbol]?.unit?.chip : undefined;
}

/** The marking shared by the elements of a package; undefined for a new package. */
export function packageValue(doc: Doc, pkg: string, exceptPart?: string): string | undefined {
  return packageParts(doc, pkg, exceptPart)[0]?.value;
}

/** Ids of all elements of the package the part belongs to (just the part when it is plain). */
export function packageOf(doc: Doc, part: Part): string[] {
  if (part.designator === null || !doc.symbols[part.symbol]?.unit) return [part.id];
  return packageParts(doc, splitDesignator(part.designator).pkg).map((p) => p.id);
}

const byNumber = (a: string, b: string): number =>
  Number(/\d+$/.exec(a)?.[0] ?? 0) - Number(/\d+$/.exec(b)?.[0] ?? 0);

/**
 * Where a new element goes (ADR-018): the first package of the same chip, by number, that has a
 * free element of this kind takes its smallest free one; otherwise a new package.
 * `kind` — the elements of one kind of one chip, by element number.
 */
export function placeElement(
  doc: Doc,
  kind: readonly SymbolDef[],
): { sym: SymbolDef; designator: string } {
  const first = kind[0];
  const chip = first?.unit?.chip;
  if (!first?.unit || first.prefix === null || chip === undefined)
    throw new Error('placeElement: not the elements of a chip');
  const packages = new Set(
    doc.parts.flatMap((p) =>
      p.designator !== null && doc.symbols[p.symbol]?.unit?.chip === chip
        ? [splitDesignator(p.designator).pkg]
        : [],
    ),
  );
  const used = new Set(doc.parts.map((p) => p.designator));
  for (const pkg of [...packages].sort(byNumber)) {
    for (const sym of kind) {
      const designator = `${pkg}.${sym.unit?.n ?? 0}`;
      if (!used.has(designator)) return { sym, designator };
    }
  }
  return { sym: first, designator: `${nextFree(used, first.prefix)}.${first.unit.n}` };
}
