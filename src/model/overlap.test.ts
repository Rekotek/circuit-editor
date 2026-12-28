import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Point } from '../units/index.ts';
import { netsOf } from './connectivity.ts';
import type { Doc, Wire, WireEnd } from './document.ts';
import { segments, wirePoints } from './geometry.ts';
import { checkInvariants } from './invariants.ts';
import { mergeOverlaps, sharedStretch } from './overlap.ts';

const p = (x: number, y: number): Point => ({ x, y });
const node = (id: string): WireEnd => ({ kind: 'node', node: id });
const free = (x: number, y: number): WireEnd => ({ kind: 'free', at: p(x, y) });

/** "Ответвления и узел": nodes e5 (95, 50) and e11 (130, 50) on the top bus, wire e6 between them. */
const example = (): Doc =>
  JSON.parse(
    readFileSync(new URL('../../examples/branches-and-node.json', import.meta.url), 'utf8'),
  ).document as Doc;

const ids = () => {
  let n = 0;
  return () => `new${++n}`;
};

const withWire = (doc: Doc, w: Wire): Doc => ({ ...doc, wires: [...doc.wires, w] });

/** Pairs of wires of one net that share a stretch of positive length. */
function overlaps(d: Doc): number {
  let n = 0;
  d.wires.forEach((w, i) => {
    for (const v of d.wires.slice(i + 1)) {
      const hit = segments(wirePoints(d, w)).some((s) =>
        segments(wirePoints(d, v)).some((t) => sharedStretch(s, t) !== null),
      );
      if (hit) n++;
    }
  });
  return n;
}

const nets = (d: Doc) =>
  netsOf(d)
    .map((n) => [...n].sort().join(' '))
    .sort();

describe('mergeOverlaps (ADR-029)', () => {
  it('returns the same document when no wires overlap', () => {
    const doc = example();
    expect(mergeOverlaps(doc, ids())).toBe(doc);
  });

  it('drops a second wire between the same two nodes', () => {
    const doc = example();
    const dup = withWire(doc, { id: 'dup', a: node('e5'), b: node('e11'), bends: [] });
    const out = mergeOverlaps(dup, ids());
    expect(out.wires.map((w) => w.id).sort()).toEqual(doc.wires.map((w) => w.id).sort());
    expect(out.nodes).toEqual(doc.nodes);
    expect(checkInvariants(out)).toEqual([]);
  });

  it('removes a stub with a free end lying on the bus (the owner case, 2026-11-26)', () => {
    const doc = example();
    const stub = withWire(doc, { id: 'stub', a: node('e5'), b: free(11000, 5000), bends: [] });
    const out = mergeOverlaps(stub, ids());
    expect(out.wires.find((w) => w.id === 'stub')).toBeUndefined();
    expect(overlaps(out)).toBe(0);
    expect(out.wires.flatMap((w) => [w.a, w.b]).filter((e) => e.kind === 'free')).toEqual([]);
    expect(nets(out)).toEqual(nets(doc));
    expect(checkInvariants(out)).toEqual([]);
  });

  it('puts a node where a wire leaves the bus', () => {
    const doc = example();
    const branch = withWire(doc, {
      id: 'branch',
      a: node('e5'),
      b: free(11000, 7000),
      bends: [p(11000, 5000)],
    });
    const out = mergeOverlaps(branch, ids());
    expect(overlaps(out)).toBe(0);
    expect(out.nodes.some((n) => n.at.x === 11000 && n.at.y === 5000)).toBe(true);
    const leg = out.wires.find((w) => w.b.kind === 'free');
    expect(leg && wirePoints(out, leg)).toEqual([p(11000, 5000), p(11000, 7000)]);
    expect(nets(out)).toEqual(nets(doc));
    expect(checkInvariants(out)).toEqual([]);
  });

  it('leaves wires of different nets alone', () => {
    const doc = example();
    const loose = withWire(doc, {
      id: 'loose',
      a: free(10000, 5000),
      b: free(12000, 5000),
      bends: [],
    });
    expect(mergeOverlaps(loose, ids())).toBe(loose);
  });
});
