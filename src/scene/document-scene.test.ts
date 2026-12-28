import { describe, expect, it } from 'vitest';
import { setBase } from '../commands/commands.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { circuitDoc, circuitWithNode } from '../test-support/fixtures.ts';
import { documentScene } from './document-scene.ts';
import type { Prim, Scene } from './types.ts';

const fonts = loadTestFonts();

function flat(items: readonly Prim[]): Prim[] {
  return items.flatMap((p) => (p.kind === 'group' ? [p, ...flat(p.children)] : [p]));
}

/** Scene with every thickness divided by the base, so scenes at different bases compare equal. */
function perBase(scene: Scene, base: number): unknown {
  const walk = (p: Prim): unknown => {
    if (p.kind === 'group') return { ...p, children: p.children.map(walk) };
    const out: Record<string, unknown> = { ...p };
    if ('stroke' in p && p.stroke) out['stroke'] = { ...p.stroke, width: p.stroke.width / base };
    if (p.kind === 'circle' && p.fill && !p.stroke) out['r'] = p.r / base;
    return out;
  };
  return { ...scene, items: scene.items.map(walk) };
}

describe('documentScene', () => {
  it('base 0.35 → 0.70 doubles every thickness and the junction dot, nothing else changes', () => {
    const d35 = circuitWithNode();
    const d70 = setBase(70)(d35);
    const s35 = documentScene(d35, fonts);
    const s70 = documentScene(d70, fonts);
    const dots = (s: Scene) => flat(s.items).filter((p) => p.kind === 'circle' && p.fill);
    // Node n1 and pin GB1 "−" (two wires).
    expect(dots(s35)).toHaveLength(2);
    expect(dots(s70).map((p) => (p as { r: number }).r)).toEqual(
      dots(s35).map((p) => 2 * (p as { r: number }).r),
    );
    const widths = (s: Scene) =>
      flat(s.items).flatMap((p) => ('stroke' in p && p.stroke ? [p.stroke.width] : []));
    expect(widths(s35).length).toBeGreaterThan(20);
    expect(widths(s70)).toEqual(widths(s35).map((w) => w * 2));
    expect(perBase(s70, 70)).toEqual(perBase(s35, 35));
  });

  it('A5 landscape page, one group per part, labels upright, deterministic', () => {
    const d = circuitDoc();
    const s = documentScene(d, fonts);
    expect([s.width, s.height]).toEqual([21000, 14800]);
    expect(s.items.filter((p) => p.kind === 'group')).toHaveLength(4);
    const texts = flat(s.items).filter((p) => p.kind === 'text');
    expect(texts.map((t) => (t.kind === 'text' ? t.line.text : '')).sort()).toEqual(
      ['+', '4,5 В', 'GB1', 'HL1', 'SA1', '−', 'Без названия'].sort(),
    );
    // Text is never inside a rotated group.
    for (const g of s.items)
      if (g.kind === 'group') expect(g.children.some((c) => c.kind === 'text')).toBe(false);
    expect(JSON.stringify(documentScene(d, fonts))).toBe(JSON.stringify(s));
  });
});

describe('junction dots on pins', () => {
  it('a pin with two wires gets a dot; a pin with one wire does not', () => {
    const s = documentScene(circuitDoc(), fonts);
    const dots = s.items.filter((p) => p.kind === 'circle' && p.fill);
    expect(dots).toHaveLength(1);
    expect(dots[0]).toMatchObject({ center: { x: 6000, y: 7500 } }); // GB1 "−": w3 and w4
  });
});
