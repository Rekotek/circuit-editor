import { describe, expect, it } from 'vitest';
import { GRID, parseSymbol } from '../model/symbol.ts';
import { bodyBox } from '../test-support/body.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { lineWidth } from '../text/index.ts';
import { chipTables, moduleTables, partRows, readCatalogMd } from '../test-support/catalog-md.ts';
import { ALL_SYMBOLS, CATALOG, ELEMENTS, elementsLike, getSymbol, SECTIONS } from './index.ts';
import pinouts from './pinouts.json' with { type: 'json' };
import lamp from './symbols/lamp.json' with { type: 'json' };

const md = readCatalogMd();
/** Symbols of each chip of CATALOG.md §4: one body, or its elements in package order (ADR-018). */
const CHIP_SYMBOLS: Record<string, readonly string[]> = {
  NE555: ['ic-ne555'],
  NE556: ['ic-ne556-1', 'ic-ne556-2'],
  CD4017: ['ic-cd4017'],
  CD4013: ['ic-cd4013-1', 'ic-cd4013-2'],
  '74HC595': ['ic-74hc595'],
  CD40106: [1, 2, 3, 4, 5, 6].map((n) => `ic-cd40106-${n}`),
  ATtiny85: ['ic-attiny85'],
  LM386: ['ic-lm386'],
};
/**
 * Other layouts of NE555 and of the NE556 halves for the timer's modes, each with the very pins
 * of its astable symbol (the author, 2026-11-26).
 */
const MODE_LAYOUTS: Record<string, string> = {
  'ic-ne555-mono': 'ic-ne555',
  'ic-ne555-bistable': 'ic-ne555',
  'ic-ne556-mono-1': 'ic-ne556-1',
  'ic-ne556-mono-2': 'ic-ne556-2',
  'ic-ne556-bistable-1': 'ic-ne556-1',
  'ic-ne556-bistable-2': 'ic-ne556-2',
};
/**
 * Drawings that leave off pins their circuit keeps unconnected (ADR-035): the symbol of the whole
 * package and the pins left off.
 */
const PARTIAL_LAYOUTS: Record<string, { full: string; omit: readonly string[] }> = {
  'ic-lm386-20': { full: 'ic-lm386', omit: ['1', '8'] },
};
/** Amplifiers drawn as an op-amp triangle with «−» and «+», no pin names (the author, 2026-11-28). */
const AMPLIFIERS = ['ic-lm386', 'ic-lm386-20'];
const CHIP_IDS = [
  ...Object.values(CHIP_SYMBOLS).flat(),
  ...Object.keys(MODE_LAYOUTS),
  ...Object.keys(PARTIAL_LAYOUTS),
];
/** The palette shows the first element of each kind; the others come through elementsLike. */
const PALETTE_CHIPS = CHIP_IDS.filter((id) => {
  const s = getSymbol(id);
  return !s.unit || elementsLike(s)[0]?.id === id;
});
const MODULE_SYMBOL: Record<string, string> = {
  'Arduino Nano': 'mod-arduino-nano',
  'Arduino Uno': 'mod-arduino-uno',
  'ESP32-S3 SuperMini': 'mod-esp32-s3-supermini',
};
/** Analogue ICs take DA, digital ones DD (GOST 2.710). */
const ANALOG = ['NE555', 'NE556', 'LM386'];
const byNumber = <T extends { number: number }>(pins: readonly T[]): T[] =>
  [...pins].sort((a, b) => a.number - b.number);

describe('catalog', () => {
  it('has every part of CATALOG.md §2–5 once, by section', () => {
    const ids = CATALOG.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const documented = [
      ...partRows(md).map((r) => r.id),
      ...PALETTE_CHIPS,
      ...Object.values(MODULE_SYMBOL),
    ];
    expect([...ids].sort()).toEqual([...documented].sort());
    expect(SECTIONS.map((s) => s.id)).toEqual([
      'passive',
      'semi',
      'power',
      'control',
      'load',
      'ic',
      'meter',
      'module',
    ]);
    expect(Object.keys(chipTables(md))).toEqual(Object.keys(CHIP_SYMBOLS));
    // The approval sheet shows every element, not only the palette's.
    expect(ALL_SYMBOLS.map((s) => s.id).sort()).toEqual(
      [...ids, ...ELEMENTS.map((s) => s.id)].filter((id, i, a) => a.indexOf(id) === i).sort(),
    );
    expect(ELEMENTS.map((s) => s.id).sort()).toEqual(
      CHIP_IDS.filter((id) => getSymbol(id).unit).sort(),
    );
    expect(Object.keys(moduleTables(md))).toEqual(Object.keys(MODULE_SYMBOL));
  });

  it('puts every pin on the 2.5 mm grid with unique pin ids', () => {
    for (const s of [...CATALOG, ...ELEMENTS]) {
      expect(new Set(s.pins.map((p) => p.id)).size, s.id).toBe(s.pins.length);
      for (const p of s.pins) {
        expect(Math.abs(p.at.x % GRID), `${s.id}:${p.id}`).toBe(0);
        expect(Math.abs(p.at.y % GRID), `${s.id}:${p.id}`).toBe(0);
      }
    }
  });

  it('matches names, pins, prefixes and default values of the tables in CATALOG.md §2–3', () => {
    const rows = partRows(md);
    expect(rows.length).toBe(31);
    for (const r of rows) {
      const s = getSymbol(r.id);
      expect(
        s.pins.map((p) => p.id),
        r.id,
      ).toEqual(r.pins);
      expect(s.prefix, r.id).toBe(r.prefix);
      expect(s.defaultValue, r.id).toBe(r.value);
      expect(s.name.ru, r.id).toBe(r.ru);
      if (r.lv !== null) expect(s.name.lv, r.id).toBe(r.lv);
      if (r.gost !== null) for (const n of r.gost.split(', ')) expect(s.gost, r.id).toContain(n);
      // Simple parts, transistors and diodes show no pin numbers (SPEC §5).
      expect(
        s.pins.every((p) => p.number === null),
        r.id,
      ).toBe(true);
    }
    expect(getSymbol('ground').netName).toBe('GND');
    expect(getSymbol('power-label').netFromValue).toBe(true);
    expect(getSymbol('net-label').netFromValue).toBe(true);
    expect(getSymbol('resistor').netFromValue).toBe(false);
  });

  it('keeps pinouts.json equal to the IC tables of CATALOG.md §4', () => {
    const tables = chipTables(md);
    for (const [chip, pins] of Object.entries(tables)) {
      const json = pinouts.chips[chip as keyof typeof pinouts.chips];
      expect(json.source, chip).toMatch(/^https:\/\//);
      expect(md, chip).toContain(json.source);
      const mine = byNumber(json.pins);
      expect(
        mine.map((p) => [p.number, p.name]),
        chip,
      ).toEqual(pins.map((p) => [p.number, p.name]));
      // Every other name the document gives is searchable.
      pins.forEach((p, i) => {
        for (const a of p.alt) expect(mine[i]?.alt, `${chip} pin ${p.number}`).toContain(a);
      });
    }
  });

  it('gives every IC the pin numbers and names of pinouts.json, each number once', () => {
    for (const [chip, ids] of Object.entries(CHIP_SYMBOLS)) {
      const syms = ids.map(getSymbol);
      const json = byNumber(pinouts.chips[chip as keyof typeof pinouts.chips].pins);
      // Every number in one element only; the halves of NE556 both carry the supply (ADR-018).
      const all = syms.flatMap((s) => s.pins.map((p) => ({ ...p, number: Number(p.number) })));
      const mine = byNumber(
        all.filter((p, i) => all.findIndex((q) => q.number === p.number) === i),
      );
      expect(
        mine.map((p) => p.number),
        chip,
      ).toEqual(json.map((_, i) => i + 1));
      expect(
        mine.map((p) => [p.number, p.name, p.alt]),
        chip,
      ).toEqual(json.map((p) => [p.number, p.name, p.alt]));
      for (const p of all.filter((q) => all.filter((r) => r.number === q.number).length > 1))
        expect(p.power, `${chip} pin ${p.number} in two elements`).toBe(true);
      for (const s of syms) {
        const id = s.id;
        if (s.unit) {
          // An element: pins named by function, the same in every element of its kind, so
          // changing DD1.1 into DD1.2 keeps the wires (ADR-018).
          // The first element of a logic package also carries the supply (the author, 2026-11-23).
          const signal = (x: typeof s) =>
            x.pins
              .filter((p) => !p.power || x.unit?.chip === 'NE556')
              .map((p) => [p.id, p.at, p.dir]);
          for (const other of elementsLike(s)) expect(signal(other), id).toEqual(signal(s));
          expect(s.unit, id).toMatchObject({ chip, of: ids.length });
          expect(s.unit.n, id).toBe(ids.indexOf(id) + 1);
        } else {
          // The pin id is the physical number: renaming a pin later does not break documents.
          for (const p of s.pins) expect(p.id, id).toBe(p.number);
        }
        // The name and the number are drawn, each once per pin; a logic gate draws no names.
        const texts = s.graphics.flatMap((g) => (g.kind === 'text' ? [g] : []));
        // A logic gate draws no names, only the supply names of the first element.
        for (const p of s.pins) {
          const names = (s.unit?.kind !== 'inverter' || p.power) && !AMPLIFIERS.includes(id);
          expect(texts.filter((t) => !t.small && t.text === p.name).length, `${id} ${p.name}`).toBe(
            names ? s.pins.filter((q) => q.name === p.name).length : 0,
          );
          expect(texts.filter((t) => t.small && t.text === p.number).length, `${id} ${p.id}`).toBe(
            1,
          );
        }
        expect(s.defaultValue, id).toBe(chip);
        expect(s.prefix, id).toBe(ANALOG.includes(chip) ? 'DA' : 'DD');
      }
    }
  });

  it('draws every pin name and number next to its own pin', () => {
    const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
      Math.hypot(a.x - b.x, a.y - b.y);
    for (const id of [...CHIP_IDS, ...Object.values(MODULE_SYMBOL)]) {
      const s = getSymbol(id);
      // A centred text is the function mark of an element (T, 1), not a pin's.
      const texts = s.graphics.flatMap((g) =>
        g.kind === 'text' && g.side !== 'center' ? [g] : [],
      );
      for (const t of texts) {
        // The pin whose lead (from its end to the body, 5 mm) passes closest to the text.
        const nearest = [...s.pins].sort((a, b) => dist(a.at, t.at) - dist(b.at, t.at))[0];
        expect(t.small ? nearest?.number : nearest?.name, `${id}: «${t.text}»`).toBe(t.text);
      }
      // And the pin line itself ends on the pin.
      for (const p of s.pins) {
        const lead = s.graphics.find(
          (g) => g.kind === 'line' && g.role === 'pin' && dist(g.from, p.at) === 0,
        );
        expect(lead, `${id}:${p.id}`).toBeDefined();
      }
    }
  });

  it('an inverse pin (~) has a circle on the body edge besides the bar (the author, 2026-11-27)', () => {
    for (const id of CHIP_IDS) {
      const s = getSymbol(id);
      const body = bodyBox(s);
      if (!body) throw new Error(`${id} has no body`);
      // The edge cuts the circle in half (GOST 2.743, the author 2026-11-27).
      const onEdge = (c: { x: number; y: number }): boolean =>
        ((c.x === body.x || c.x === body.x + body.w) && c.y >= body.y && c.y <= body.y + body.h) ||
        ((c.y === body.y || c.y === body.y + body.h) && c.x >= body.x && c.x <= body.x + body.w);
      const circles = s.graphics.filter((g) => g.kind === 'circle');
      // A logic gate has no names: its output is inverse by its function.
      const inverse =
        s.unit?.kind === 'inverter'
          ? s.pins.filter((p) => p.dir === 'right')
          : s.pins.filter((p) => p.name.startsWith('~'));
      expect(circles.length, id).toBe(inverse.length);
      for (const p of inverse) {
        const lead = s.graphics.find(
          (g) =>
            g.kind === 'line' &&
            g.role === 'pin' &&
            ((g.from.x === p.at.x && g.from.y === p.at.y) ||
              (g.to.x === p.at.x && g.to.y === p.at.y)),
        );
        if (lead?.kind !== 'line') throw new Error(`${id}:${p.id} has no lead`);
        const inner = lead.from.x === p.at.x && lead.from.y === p.at.y ? lead.to : lead.from;
        // The lead reaches the outer side of the circle, whose centre is on the body edge.
        const c = circles.find(
          (g) =>
            g.kind === 'circle' && Math.hypot(g.center.x - inner.x, g.center.y - inner.y) === g.r,
        );
        if (c?.kind !== 'circle') throw new Error(`${id}:${p.id} has no circle at its lead`);
        expect(onEdge(c.center), `${id}:${p.id}`).toBe(true);
        // As thick as the body and empty inside: no line of the symbol comes within the circle
        // (the author, 2026-11-27).
        expect(c.role, `${id}:${p.id}`).toBe('thick');
        for (const g of s.graphics) {
          if (g.kind === 'rect') throw new Error(`${id}: a whole rectangle crosses the circle`);
          const pts = g.kind === 'polyline' ? g.points : g.kind === 'line' ? [g.from, g.to] : [];
          pts.slice(1).forEach((b, i) => {
            const a = pts[i]!;
            // Distance from the centre to the segment a–b.
            const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
            const dot = (c.center.x - a.x) * (b.x - a.x) + (c.center.y - a.y) * (b.y - a.y);
            const t = Math.max(0, Math.min(1, dot / len2));
            const d = Math.hypot(
              a.x + t * (b.x - a.x) - c.center.x,
              a.y + t * (b.y - a.y) - c.center.y,
            );
            expect(d, `${id}:${p.id} — a line inside the circle`).toBeGreaterThanOrEqual(c.r);
          });
        }
      }
    }
  });

  it('the hysteresis sign of CD40106 stands taller than wide (the author, 2026-11-27)', () => {
    const inverters = CHIP_IDS.map(getSymbol).filter((s) => s.unit?.kind === 'inverter');
    expect(inverters).toHaveLength(6);
    for (const s of inverters) {
      const pts = s.graphics.flatMap((g) =>
        g.kind === 'polyline' && g.role === 'thin' ? g.points : [],
      );
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      // Tails included, the sign is still taller than wide.
      expect(Math.max(...ys) - Math.min(...ys), s.id).toBeGreaterThan(
        Math.max(...xs) - Math.min(...xs),
      );
    }
  });

  it('draws supply pins up, ground pins down, and marks them as power', () => {
    for (const id of [...CHIP_IDS, ...Object.values(MODULE_SYMBOL)]) {
      const s = getSymbol(id);
      for (const p of s.pins) {
        const supply = ['VCC', 'VDD', 'VS', '5V', '3V3', '3.3V', 'VIN', 'IOREF'].includes(p.name);
        const ground = ['GND', 'VSS'].includes(p.name);
        expect(p.power, `${id}:${p.name}`).toBe(supply || ground);
        if (supply) expect(p.dir, `${id}:${p.name}`).toBe('up');
        if (ground) expect(p.dir, `${id}:${p.name}`).toBe('down');
      }
      // The body outline is thicker than a wire (SPEC §4).
      expect(bodyBox(s), id).not.toBeNull();
    }
  });

  it('centres a lone top pin and a lone bottom pin on the body, mirrored (the author, 2026-11-26)', () => {
    let checked = 0;
    for (const id of CHIP_IDS) {
      const s = getSymbol(id);
      const up = s.pins.filter((p) => p.dir === 'up');
      const down = s.pins.filter((p) => p.dir === 'down');
      if (up.length !== 1 || down.length !== 1) continue;
      const body = bodyBox(s);
      if (!body) throw new Error(`${id}: no body`);
      const cx = body.x + body.w / 2;
      const cy = body.y + body.h / 2;
      expect(up[0]!.at.x, `${id}: top pin`).toBe(cx);
      expect(down[0]!.at.x, `${id}: bottom pin`).toBe(cx);
      expect(up[0]!.at.y + down[0]!.at.y, `${id}: pin ends`).toBe(2 * cy);
      for (const p of [up[0]!, down[0]!]) {
        expect(Math.abs(p.at.x % GRID), `${id}:${p.id}`).toBe(0);
        expect(Math.abs(p.at.y % GRID), `${id}:${p.id}`).toBe(0);
      }
      checked++;
    }
    // CD4013 and CD40106 first elements, CD4017, 74HC595, ATtiny85.
    expect(checked).toBe(5);
  });

  it('mirrors the top and the bottom pins of every IC about its middle line (the author, 2026-11-26)', () => {
    let checked = 0;
    // A rectangle's rule: the amplifier triangle keeps the places of TI's circuits.
    for (const id of CHIP_IDS.filter((i) => !AMPLIFIERS.includes(i))) {
      const s = getSymbol(id);
      const body = bodyBox(s);
      if (!body) throw new Error(`${id}: no body`);
      const cx = body.x + body.w / 2;
      for (const dir of ['up', 'down'] as const) {
        const xs = s.pins
          .filter((p) => p.dir === dir)
          .map((p) => p.at.x)
          .sort((a, b) => a - b);
        if (xs.length === 0) continue;
        xs.forEach((x, i) => expect(x + xs[xs.length - 1 - i]!, `${id}: ${dir} pins`).toBe(2 * cx));
        checked++;
      }
    }
    // NE555 and both NE556 halves in three modes, and the five ICs with lone supply pins, top
    // and bottom.
    expect(checked).toBe(28);
  });

  it('draws the timer modes with the very pins of the astable symbol (the author, 2026-11-26)', () => {
    const pins = (id: string) =>
      getSymbol(id)
        .pins.map((p) => [p.id, p.name, p.number, p.power, p.alt])
        .sort((a, b) => String(a[2]).localeCompare(String(b[2])));
    for (const [id, astable] of Object.entries(MODE_LAYOUTS)) {
      expect(pins(id), id).toEqual(pins(astable));
      expect(getSymbol(id).prefix, id).toBe('DA');
      expect(getSymbol(id).unit?.n, id).toBe(getSymbol(astable).unit?.n);
    }
  });

  it('draws an amplifier as a triangle with «−» and «+» at its inputs (the author, 2026-11-28)', () => {
    for (const id of AMPLIFIERS) {
      const s = getSymbol(id);
      const tri = s.graphics.filter((g) => g.kind === 'polyline' && g.role === 'thick');
      expect(tri.length, id).toBe(1);
      const [t] = tri;
      if (t?.kind !== 'polyline') throw new Error(id);
      expect(t.closed, id).toBe(true);
      expect(t.points.length, id).toBe(3);
      expect(
        s.graphics.some((g) => g.kind === 'rect'),
        id,
      ).toBe(false);
      // The output at the apex; the inputs on the left side, each with its sign beside it.
      const apex = [...t.points].sort((a, b) => b.x - a.x)[0]!;
      const out = s.pins.find((p) => p.name === 'OUT')!;
      expect(out.dir, id).toBe('right');
      expect(out.at.y, id).toBe(apex.y);
      for (const [name, text] of [
        ['−IN', '−'],
        ['+IN', '+'],
      ] as const) {
        const p = s.pins.find((q) => q.name === name)!;
        expect(p.dir, `${id} ${name}`).toBe('left');
        const signs = s.graphics.filter((g) => g.kind === 'sign' && g.text === text);
        expect(signs.length, `${id} ${name}`).toBe(1);
        const sg = signs[0]!;
        if (sg.kind !== 'sign') throw new Error(id);
        expect(sg.at.y, `${id} ${name}`).toBe(p.at.y);
        expect(sg.at.x, `${id} ${name}`).toBeGreaterThan(Math.min(...t.points.map((q) => q.x)));
      }
      // Every pin line reaches the triangle: its inner end lies on one of the sides.
      const sides = t.points.map((a, i) => [a, t.points[(i + 1) % 3]!] as const);
      for (const p of s.pins) {
        const lead = s.graphics.find(
          (g) =>
            g.kind === 'line' && g.role === 'pin' && g.from.x === p.at.x && g.from.y === p.at.y,
        );
        if (lead?.kind !== 'line') throw new Error(`${id}:${p.id} has no lead`);
        const e = lead.to;
        const on = sides.some(
          ([a, b]) =>
            (b.x - a.x) * (e.y - a.y) === (b.y - a.y) * (e.x - a.x) &&
            e.x >= Math.min(a.x, b.x) &&
            e.x <= Math.max(a.x, b.x) &&
            e.y >= Math.min(a.y, b.y) &&
            e.y <= Math.max(a.y, b.y),
        );
        expect(on, `${id}:${p.id}`).toBe(true);
      }
      // No pin names inside, only the signs and the numbers.
      for (const p of s.pins)
        expect(
          s.graphics.some((g) => g.kind === 'text' && !g.small && g.text === p.name),
          `${id} ${p.name}`,
        ).toBe(false);
    }
  });

  it('leaves off only the pins its circuit keeps unconnected (ADR-035)', () => {
    const pins = (id: string) =>
      getSymbol(id)
        .pins.map((p) => [p.id, p.name, p.number, p.power, p.alt])
        .sort((a, b) => String(a[2]).localeCompare(String(b[2])));
    for (const [id, { full, omit }] of Object.entries(PARTIAL_LAYOUTS)) {
      expect(pins(id), id).toEqual(pins(full).filter((p) => !omit.includes(String(p[2]))));
      expect(getSymbol(id).prefix, id).toBe(getSymbol(full).prefix);
      expect(getSymbol(id).defaultValue, id).toBe(getSymbol(full).defaultValue);
    }
  });

  it('gives every module the board markings of CATALOG.md §5, without numbers', () => {
    const tables = moduleTables(md);
    for (const [name, id] of Object.entries(MODULE_SYMBOL)) {
      const s = getSymbol(id);
      const documented = Object.values(tables[name] ?? {}).flat();
      expect(s.pins.map((p) => p.name).sort(), id).toEqual([...documented].sort());
      expect(
        s.pins.every((p) => p.number === null),
        id,
      ).toBe(true);
      expect(s.prefix, id).toBe('A');
    }
    expect(getSymbol('mod-esp32-s3-supermini').pins.length).toBe(18);
    expect(getSymbol('mod-esp32-s3-supermini').pins.find((p) => p.id === 'TX')?.alt).toEqual([
      'GPIO43',
    ]);
  });

  it('approval: the author approved every symbol on the approval sheet (2026-11-22, 2026-11-23)', () => {
    // A new or changed symbol comes in as `pending` and is listed here until it is approved.
    // 2026-11-23: the author approved the elements of NE556, CD4013, CD40106 and every symbol
    // redrawn after the marks on the sheet.
    const pending = [...CATALOG, ...ELEMENTS].filter((s) => s.approval !== 'approved');
    // 2026-11-26: the author approved CD4013 DD1.1 version 2 (VDD centred), NE555 version 3 and
    // the NE556 halves version 2 (pairs mirrored about the middle line).
    // 2026-11-26: the author approved the NE555 layouts for the monostable and bistable modes;
    // the NE556 halves repeat them.
    // 2026-11-27: the author approved CD4013 without «T», the marking inside, a circle on ~Q.
    // 2026-11-27: the author approved circles on every inverse pin (~RES, ~SRCLR, ~OE).
    // 2026-11-27: the author asked for the circle on the body edge (GOST 2.743).
    // 2026-11-28: the author approved LM386 as an op-amp triangle, in both drawings.
    // 2026-12-10: the author approved CD4017 version 3 and 74HC595 version 6 (rows 7.5 mm apart).
    // 2026-12-10: the author approved CD4017 version 4 and 74HC595 version 7 (less room at the
    // top and bottom, no empty row before CO and QH').
    expect([...new Set(pending.map((s) => s.id))]).toEqual([]);
    // The LED carries VD since version 2 (the author's answer); the lamp stays HL.
    expect(getSymbol('led')).toMatchObject({ version: 2, prefix: 'VD' });
    expect(getSymbol('lamp').prefix).toBe('HL');
  });

  it('keeps LEDs on neighbouring outputs of CD4017 and 74HC595 apart (the author, 2026-12-10)', () => {
    type P = { x: number; y: number };
    const lines: [P, P][] = getSymbol('led').graphics.flatMap((g): [P, P][] => {
      if (g.kind === 'line') return [[g.from, g.to]];
      if (g.kind !== 'polyline') return [];
      const pts = g.closed ? [...g.points, g.points[0]] : g.points;
      return pts.slice(1).flatMap((q, i) => {
        const a = pts[i];
        return a && q ? [[a, q] as [P, P]] : [];
      });
    });
    expect(lines.length).toBeGreaterThan(8);
    const cross = (o: P, a: P, b: P): number =>
      (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    // A proper crossing: lines one after another on the same straight do not count.
    const meet = ([a, b]: [P, P], [c, d]: [P, P]): boolean =>
      cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
    /** Do two LEDs standing `dy` apart, one under the other, run into each other? */
    const collide = (dy: number): boolean =>
      lines.some((l) =>
        lines.some((m) =>
          meet(l, [
            { x: m[0].x, y: m[0].y + dy },
            { x: m[1].x, y: m[1].y + dy },
          ]),
        ),
      );
    // The pitch of the other ICs: the reason for this rule.
    expect(collide(500)).toBe(true);
    for (const id of ['ic-cd4017', 'ic-74hc595']) {
      const ys = getSymbol(id)
        .pins.filter((p) => p.dir === 'right')
        .map((p) => p.at.y)
        .sort((a, b) => a - b);
      expect(ys.length, id).toBeGreaterThan(8);
      ys.slice(1).forEach((y, i) => {
        // At 7.5 mm a barb of the lower LED's arrow reaches 0.14 mm over the end of the upper
        // LED's bar: less than a line's thickness, so they touch and do not cross. 10 mm is clear,
        // but CD4017 would not fit the landscape A5 sheet (the author chose 7.5 mm, 2026-12-10).
        expect(collide(y - (ys[i] ?? y) + 20), `${id} rows ${i} and ${i + 1}`).toBe(false);
      });
    }
  });

  it('keeps the supply names of CD4017 and 74HC595 clear of the row names, standing and turned (the author, 2026-12-10)', () => {
    const face = loadTestFonts().regular;
    const EM = 350;
    type Box = { x0: number; y0: number; x1: number; y1: number };
    const overlap = (a: Box, b: Box): boolean =>
      a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
    for (const id of ['ic-cd4017', 'ic-74hc595']) {
      const s = getSymbol(id);
      const names = s.graphics.flatMap((g) => (g.kind === 'text' && !g.small ? [g] : []));
      // Row names turn with the part: the same box in the symbol's own axes at 0° and at 90°.
      const rows: Box[] = names
        .filter((g) => g.side === 'left' || g.side === 'right')
        .map((g) => {
          const w = lineWidth(face, g.text.replaceAll('~', ''), EM);
          const x0 = g.side === 'right' ? g.at.x : g.at.x - w;
          return { x0, x1: x0 + w, y0: g.at.y - EM / 2, y1: g.at.y + EM / 2 };
        });
      const ends = names.filter((g) => g.side === 'up' || g.side === 'down');
      expect(rows.length, id).toBeGreaterThan(10);
      expect(ends.length, id).toBe(2);
      for (const g of ends) {
        const w = lineWidth(face, g.text, EM);
        const into = g.side === 'down' ? 1 : -1;
        // Standing: the name lies across the body. Turned by 90° it stays horizontal on the
        // sheet, so in the symbol's axes it runs along the rows, into the body.
        const standing = [g.at.y, g.at.y + into * EM].sort((a, b) => a - b);
        const turned = [g.at.y, g.at.y + into * w].sort((a, b) => a - b);
        const boxes: Box[] = [
          { x0: g.at.x - w / 2, x1: g.at.x + w / 2, y0: standing[0] ?? 0, y1: standing[1] ?? 0 },
          { x0: g.at.x - EM / 2, x1: g.at.x + EM / 2, y0: turned[0] ?? 0, y1: turned[1] ?? 0 },
        ];
        for (const b of boxes)
          expect(
            rows.some((r) => overlap(r, b)),
            `${id} ${g.text}`,
          ).toBe(false);
      }
    }
  });

  it('rejects a pin off the grid and a duplicate pin id', () => {
    const off = structuredClone(lamp);
    off.pins[0]!.at.x = -1010;
    expect(() => parseSymbol(off)).toThrow(/grid/);
    const dup = structuredClone(lamp);
    dup.pins[1]!.id = '1';
    expect(() => parseSymbol(dup)).toThrow(/duplicate/);
  });
});
