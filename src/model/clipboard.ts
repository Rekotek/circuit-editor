import type { Point } from '../units/index.ts';
import {
  isDesignatorFree,
  nextFree,
  packageChip,
  packageValue,
  placeElement,
  splitDesignator,
} from './designators.ts';
import { newDocument, type Doc, type Part, type Wire, type WireEnd } from './document.ts';
import { endPosition, isPinJoint } from './geometry.ts';
import { idsOf, type Selection } from './selection.ts';
import type { PartScale } from './part-size.ts';
import type { SymbolDef } from './symbol.ts';
import { normalizeTopology } from './topology.ts';

/**
 * A copied group: a small self-contained piece of a document (SPEC §2.5). `partScale` — the part
 * size its wires were drawn at (ADR-031): a paste at another size re-routes them first.
 */
export type Clip = Pick<Doc, 'symbols' | 'parts' | 'wires' | 'nodes' | 'texts'> & {
  readonly partScale: PartScale;
};

export function isEmptyClip(c: Clip): boolean {
  return c.parts.length + c.wires.length + c.texts.length === 0;
}

/**
 * Copy the selected parts, wires and text blocks. Links inside the group are kept; a wire end
 * on a part outside the group becomes a free end; nodes come along with their copied wires and
 * are normalised (a node left with two wires merges them).
 */
export function copySelection(doc: Doc, sel: Selection): Clip {
  const partIds = idsOf(sel, 'part');
  const wireIds = idsOf(sel, 'wire');
  const textIds = idsOf(sel, 'text');
  const parts = doc.parts.filter((p) => partIds.has(p.id));
  const cut = (e: WireEnd): WireEnd =>
    e.kind === 'pin' && !partIds.has(e.part) ? { kind: 'free', at: endPosition(doc, e) } : e;
  // A pin-to-pin joint goes with its two parts and only with both (ADR-022).
  const both = (w: Wire): boolean =>
    w.a.kind === 'pin' && w.b.kind === 'pin' && partIds.has(w.a.part) && partIds.has(w.b.part);
  const wires = doc.wires
    .filter((w) => (isPinJoint(doc, w) ? both(w) : wireIds.has(w.id)))
    .map((w) => ({ ...w, a: cut(w.a), b: cut(w.b) }));
  const used = new Set(
    wires.flatMap((w) => [w.a, w.b]).flatMap((e) => (e.kind === 'node' ? [e.node] : [])),
  );
  const symbols = Object.fromEntries(
    Object.entries(doc.symbols).filter(([id]) => parts.some((p) => p.symbol === id)),
  );
  const piece = normalizeTopology({
    ...newDocument(),
    style: doc.style,
    symbols,
    parts,
    wires,
    nodes: doc.nodes.filter((n) => used.has(n.id)),
  });
  return {
    symbols,
    parts: piece.parts,
    wires: piece.wires,
    nodes: piece.nodes,
    texts: doc.texts.filter((t) => textIds.has(t.id)),
    partScale: doc.style.partScale,
  };
}

/**
 * Paste a clip shifted by `offset`, with new ids. A designator that is already taken is
 * replaced by the smallest free number of its prefix (ADR-012). Elements of a chip move as a
 * package (ADR-018); a single element whose place is taken goes, like a new one from the palette,
 * to the first free element of its kind — `elementsOf` gives the elements of that kind (the
 * editor passes the catalog's). The clip must be at the document's part size (`clipAtScale`).
 * Returns the pasted items.
 */
export function pasteClip(
  doc: Doc,
  clip: Clip,
  offset: Point,
  newId: () => string,
  elementsOf: (sym: SymbolDef) => readonly SymbolDef[] = () => [],
): { doc: Doc; selection: Selection } {
  const map = new Map<string, string>();
  const fresh = (old: string): string => {
    let id = map.get(old);
    if (id === undefined) {
      id = newId();
      map.set(old, id);
    }
    return id;
  };
  const shift = (p: Point): Point => ({ x: p.x + offset.x, y: p.y + offset.y });
  let next: Doc = { ...doc, symbols: { ...clip.symbols, ...doc.symbols } };
  const used = new Set(next.parts.map((p) => p.designator));
  const unitOf = (p: Part) => next.symbols[p.symbol]?.unit;
  // Elements first, package by package: a package keeps its number when all its pasted
  // elements are free there and it holds the same chip. Otherwise a single element takes the
  // first free element of its kind, and a group gets one new package number.
  const elements = new Map<string, Part>();
  const placed = (): Doc => ({ ...next, parts: [...next.parts, ...elements.values()] });
  const done = new Set<string>();
  for (const p of clip.parts) {
    const unit = unitOf(p);
    if (p.designator === null || !unit) continue;
    const { pkg } = splitDesignator(p.designator);
    if (done.has(pkg)) continue;
    done.add(pkg);
    const mine = clip.parts.filter(
      (q) => q.designator !== null && unitOf(q) && splitDesignator(q.designator).pkg === pkg,
    );
    const chip = packageChip(placed(), pkg);
    const keep =
      (chip === undefined || chip === unit.chip) &&
      mine.every(
        (q) =>
          q.designator !== null &&
          !used.has(q.designator) &&
          isDesignatorFree(placed(), q.designator),
      );
    const sym = next.symbols[p.symbol];
    const kind = sym ? elementsOf(sym) : [];
    // Pins of the element that carry wires in the clip: the new place must have them all.
    const wired = new Set(
      clip.wires.flatMap((w) =>
        [w.a, w.b].flatMap((e) => (e.kind === 'pin' && e.part === p.id ? [e.pin] : [])),
      ),
    );
    const fits = (s: SymbolDef) => [...wired].every((pin) => s.pins.some((q) => q.id === pin));
    const at = !keep && mine.length === 1 && kind.length > 0 ? placeElement(placed(), kind) : null;
    if (at && fits(at.sym)) {
      const target = splitDesignator(at.designator).pkg;
      next = next.symbols[at.sym.id]
        ? next
        : { ...next, symbols: { ...next.symbols, [at.sym.id]: at.sym } };
      const value = packageValue(placed(), target) ?? p.value;
      elements.set(p.id, { ...p, designator: at.designator, symbol: at.sym.id, value });
      used.add(at.designator);
      continue;
    }
    const prefix = sym?.prefix ?? pkg.replace(/\d+$/, '');
    const target = keep ? pkg : nextFree(used, prefix);
    for (const q of mine) {
      const designator = `${target}.${splitDesignator(q.designator ?? '').n ?? 0}`;
      elements.set(q.id, { ...q, designator });
      used.add(designator);
    }
  }
  // First pass: a designator that is free in the document is kept by the first part that has it,
  // so a clip R1, R2 pasted where only R1 is taken becomes R3, R2 — not R2, R3.
  const keeps = clip.parts.map((p) => {
    const d = p.designator;
    if (d === null || unitOf(p)) return false;
    // Taken by a part, or as the number of a package of elements.
    if (used.has(d) || [...used].some((u) => u !== null && splitDesignator(u).pkg === d))
      return false;
    used.add(d);
    return true;
  });
  // Second pass: the others take the smallest free number of their prefix (ADR-012).
  const parts = clip.parts.map((p, i) => {
    const element = elements.get(p.id);
    if (element) return { ...element, ...shift(p), id: fresh(`p:${p.id}`) };
    let designator = p.designator;
    if (designator !== null && !keeps[i]) {
      const prefix = next.symbols[p.symbol]?.prefix ?? designator.replace(/\d+.*$/, '');
      designator = nextFree(used, prefix);
      used.add(designator);
    }
    return { ...p, ...shift(p), id: fresh(`p:${p.id}`), designator };
  });
  next = { ...next, parts: [...next.parts, ...parts] };
  const end = (e: WireEnd): WireEnd => {
    switch (e.kind) {
      case 'pin':
        return { ...e, part: fresh(`p:${e.part}`) };
      case 'node':
        return { kind: 'node', node: fresh(`n:${e.node}`) };
      case 'free':
        return { kind: 'free', at: shift(e.at) };
    }
  };
  const wires = clip.wires.map((w) => ({
    id: fresh(`w:${w.id}`),
    a: end(w.a),
    b: end(w.b),
    bends: w.bends.map(shift),
  }));
  const nodes = clip.nodes.map((n) => ({ id: fresh(`n:${n.id}`), at: shift(n.at) }));
  const texts = clip.texts.map((t) => ({ ...t, ...shift(t), id: fresh(`t:${t.id}`) }));
  return {
    doc: {
      ...next,
      wires: [...next.wires, ...wires],
      nodes: [...next.nodes, ...nodes],
      texts: [...next.texts, ...texts],
    },
    selection: [
      ...parts.map((p) => ({ kind: 'part' as const, id: p.id })),
      ...wires.map((w) => ({ kind: 'wire' as const, id: w.id })),
      ...texts.map((t) => ({ kind: 'text' as const, id: t.id })),
    ],
  };
}
