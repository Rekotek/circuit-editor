import { isHmm, type Point } from '../units/index.ts';
import { splitDesignator } from './designators.ts';
import type { Doc, WireEnd } from './document.ts';
import { isPinJoint, samePoint, segments, wirePoints } from './geometry.ts';

/** Model invariants (CLAUDE.md). Returns human-readable violations; empty = valid. */
export function checkInvariants(doc: Doc): string[] {
  const errors: string[] = [];
  const int = (v: number, what: string) => {
    if (!isHmm(v)) errors.push(`${what}: ${v} is not an integer`);
  };
  const pt = (p: Point, what: string) => {
    int(p.x, `${what}.x`);
    int(p.y, `${what}.y`);
  };

  const ids = new Set<string>();
  const uniqueId = (id: string, what: string) => {
    if (ids.has(id)) errors.push(`${what}: duplicate id ${id}`);
    ids.add(id);
  };

  int(doc.style.base, 'style.base');
  int(doc.page.margin, 'page.margin');
  int(doc.text.labelSize, 'text.labelSize');
  int(doc.text.textSize, 'text.textSize');
  for (const t of doc.texts) {
    uniqueId(t.id, `text ${t.id}`);
    pt(t, `text ${t.id}`);
    int(t.w, `text ${t.id}.w`);
    int(t.h, `text ${t.id}.h`);
  }
  pt(doc.bom, 'bom');
  int(doc.bom.w, 'bom.w');
  const rowIds = new Set<string>();
  for (const r of doc.bom.manual) {
    if (rowIds.has(r.id)) errors.push(`bom row ${r.id}: duplicate id`);
    rowIds.add(r.id);
  }

  const designators = new Set<string>();
  /** Package number → its chip (null: a plain part has that number). */
  const packages = new Map<string, string | null>();
  for (const p of doc.parts) {
    uniqueId(p.id, `part ${p.id}`);
    pt(p, `part ${p.id}`);
    pt(p.labels.designator, `part ${p.id} designator label`);
    pt(p.labels.value, `part ${p.id} value label`);
    const s = doc.symbols[p.symbol];
    if (!s) errors.push(`part ${p.id}: no snapshot of symbol ${p.symbol}`);
    if (p.designator !== null) {
      if (designators.has(p.designator)) errors.push(`designator ${p.designator} is not unique`);
      designators.add(p.designator);
      // ADR-018: an element is DDn.k with k its element number; a package holds one chip.
      // A plain part may still be named DD1.1 by hand (documents written before ADR-018).
      const { pkg, n } = splitDesignator(p.designator);
      const chip = s?.unit?.chip ?? null;
      if (s?.unit && n !== s.unit.n)
        errors.push(`part ${p.id}: ${p.designator} is not element ${s.unit.n} of its chip`);
      const before = packages.get(pkg);
      if (before !== undefined && before !== chip)
        errors.push(`package ${pkg}: elements of different chips or a plain part`);
      packages.set(pkg, chip);
    }
  }

  const degree = new Map<string, number>();
  for (const n of doc.nodes) {
    uniqueId(n.id, `node ${n.id}`);
    pt(n.at, `node ${n.id}`);
    degree.set(n.id, 0);
  }

  const endOk = (w: string, e: WireEnd): boolean => {
    switch (e.kind) {
      case 'pin': {
        const part = doc.parts.find((p) => p.id === e.part);
        const s = part && doc.symbols[part.symbol];
        if (!s || !s.pins.some((p) => p.id === e.pin)) {
          errors.push(`wire ${w}: dangling pin reference ${e.part}:${e.pin}`);
          return false;
        }
        return true;
      }
      case 'node':
        if (!degree.has(e.node)) {
          errors.push(`wire ${w}: dangling node reference ${e.node}`);
          return false;
        }
        degree.set(e.node, (degree.get(e.node) ?? 0) + 1);
        return true;
      case 'free':
        pt(e.at, `wire ${w} free end`);
        return true;
    }
  };

  for (const w of doc.wires) {
    uniqueId(w.id, `wire ${w.id}`);
    w.bends.forEach((b, i) => pt(b, `wire ${w.id} bend ${i}`));
    const okA = endOk(w.id, w.a);
    const okB = endOk(w.id, w.b);
    if (!okA || !okB) continue;
    if (isPinJoint(doc, w)) continue;
    const pts = wirePoints(doc, w);
    segments(pts).forEach(([p, q], i) => {
      // Horizontal, vertical or slanted (ADR-024); never zero-length.
      if (samePoint(p, q)) {
        errors.push(`wire ${w.id}: segment ${i + 1} has zero length`);
      }
    });
  }

  for (const [id, d] of degree) {
    if (d <= 2) errors.push(`node ${id}: degree ${d} (must be ≥ 3)`);
  }
  return errors;
}
