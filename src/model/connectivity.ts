import type { Doc, WireEnd } from './document.ts';

/** Union-find over string keys. */
class UnionFind {
  private readonly parent = new Map<string, string>();

  find(k: string): string {
    let root = this.parent.get(k) ?? k;
    if (root === k) {
      this.parent.set(k, k);
      return k;
    }
    root = this.find(root);
    this.parent.set(k, root);
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
}

export const pinKey = (part: string, pin: string): string => `${part}:${pin}`;

function endKey(wireId: string, side: 'a' | 'b', end: WireEnd): string {
  switch (end.kind) {
    case 'pin':
      return pinKey(end.part, end.pin);
    case 'node':
      return `node:${end.node}`;
    case 'free':
      return `free:${wireId}:${side}`;
  }
}

/** Keys of the things a net can hold: a pin, a node, a free wire end, a whole wire. */
export const nodeKey = (id: string): string => `node:${id}`;
export const wireKey = (id: string): string => `wire:${id}`;

/** Net name a part gives to its pins: fixed by the symbol (ground) or the part's value (labels). */
export function partNetName(doc: Doc, part: Doc['parts'][number]): string | null {
  const s = doc.symbols[part.symbol];
  if (!s) return null;
  if (s.netName) return s.netName;
  const name = part.value.trim();
  return s.netFromValue && name !== '' ? name : null;
}

function build(doc: Doc): { uf: UnionFind; pins: string[] } {
  const uf = new UnionFind();
  for (const w of doc.wires) {
    uf.union(wireKey(w.id), endKey(w.id, 'a', w.a));
    uf.union(wireKey(w.id), endKey(w.id, 'b', w.b));
  }
  const pins: string[] = [];
  for (const p of doc.parts) {
    const s = doc.symbols[p.symbol];
    if (!s) continue;
    const net = partNetName(doc, p);
    for (const pin of s.pins) {
      const k = pinKey(p.id, pin.id);
      pins.push(k);
      if (net !== null) uf.union(k, `net:${net}`);
    }
  }
  return { uf, pins };
}

/**
 * Net lookup for any key (pinKey, nodeKey, wireKey): two keys are connected when the returned
 * ids are equal. Only explicit links count (ADR-003): wire ends on pins or nodes, plus equal
 * net names (ground → GND, power and net labels by their text).
 */
export function netFinder(doc: Doc): (key: string) => string {
  const { uf } = build(doc);
  return (key) => uf.find(key);
}

/**
 * Nets of the document as pin lists. Coinciding coordinates do not connect.
 * Result: every pin of every part in exactly one net; nets and their members sorted.
 */
export function netsOf(doc: Doc): string[][] {
  const { uf, pins } = build(doc);
  const groups = new Map<string, string[]>();
  for (const k of pins) {
    const r = uf.find(k);
    groups.set(r, [...(groups.get(r) ?? []), k]);
  }
  // Every group is non-empty and sorted, so its first key orders the nets.
  return [...groups.values()]
    .map((g) => g.sort())
    .sort((x, y) => ((x[0] ?? '') < (y[0] ?? '') ? -1 : 1));
}
