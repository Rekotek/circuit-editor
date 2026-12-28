// Reads the tables of docs/CATALOG.md, so tests compare the definitions with the document the
// author approves rather than with a copy typed into the test. Used by tests only (Node).
import { readFileSync } from 'node:fs';

const cells = (row: string): string[] =>
  row
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());
const dash = (s: string): string | null => (s === '—' || s === '' ? null : s);

function section(md: string, heading: RegExp): string {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => heading.test(l));
  if (start < 0) throw new Error(`CATALOG.md: no heading ${String(heading)}`);
  const level = /^#+/.exec(lines[start] ?? '')?.[0].length ?? 2;
  const end = lines.findIndex((l, i) => i > start && new RegExp(`^#{1,${level}} `).test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

/** Body rows of the markdown tables in a piece of text (header and separator rows dropped). */
function tableRows(text: string): { header: string[]; rows: string[][] }[] {
  const tables: { header: string[]; rows: string[][] }[] = [];
  let current: { header: string[]; rows: string[][] } | null = null;
  for (const l of text.split('\n')) {
    if (!l.startsWith('|')) {
      current = null;
      continue;
    }
    if (/^\|\s*-/.test(l)) continue;
    if (!current) {
      current = { header: cells(l), rows: [] };
      tables.push(current);
    } else current.rows.push(cells(l));
  }
  return tables;
}

export interface PartRow {
  readonly id: string;
  readonly ru: string;
  readonly lv: string | null;
  readonly prefix: string | null;
  readonly gost: string | null;
  readonly pins: string[];
  readonly value: string | null;
}

/** §2 and §3: one row per simple part or semiconductor. */
export function partRows(md: string): PartRow[] {
  const out: PartRow[] = [];
  for (const heading of [/^## 2\./, /^## 3\./]) {
    for (const t of tableRows(section(md, heading))) {
      for (const r of t.rows) {
        const [id = '', name = '', prefix = '', gost = '', pins = '', value = ''] = r;
        const [ru = '', lv] = name.split(' / ');
        const ticked = [...pins.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
        out.push({
          id,
          ru,
          lv: lv ?? null,
          prefix: dash(prefix),
          gost: dash(gost),
          pins:
            ticked.length > 0
              ? ticked
              : pins
                  .replace(/\(.*\)/, '')
                  .split(',')
                  .map((s) => s.trim()),
          value: dash(value),
        });
      }
    }
  }
  return out;
}

export interface ChipPin {
  readonly number: number;
  readonly name: string;
  /** Other names the document gives (NXP names, TI letters, alternate functions). */
  readonly alt: string[];
}

/** §4: pins of every IC by the heading's part name (`NE555`, `74HC595`, …). */
export function chipTables(md: string): Record<string, ChipPin[]> {
  const out: Record<string, ChipPin[]> = {};
  const body = section(md, /^## 4\./);
  const parts = body.split(/^### /m).slice(1);
  for (const part of parts) {
    const chip = /^4\.\d+\. (\S+)/.exec(part)?.[1];
    const [table] = tableRows(part);
    if (!chip || !table) throw new Error('CATALOG.md §4: heading or table missing');
    const h = table.header;
    const pins: ChipPin[] = [];
    const add = (name: string, n: string, alt: string[] = []): void => {
      if (dash(n) !== null) pins.push({ number: Number(n), name, alt });
    };
    for (const r of table.rows) {
      if (h[0] === 'Группа') {
        // Group | name | [NXP name] | № | [alternates]
        const at = h.indexOf('№');
        const nxp = h.indexOf('Имя (NXP)');
        const alts = h.indexOf('Альтернативы');
        const name = r[1] ?? '';
        const alt = [
          ...(nxp >= 0 && r[nxp] !== name ? [r[nxp] ?? ''] : []),
          ...(alts >= 0 ? (r[alts] ?? '').split(',').map((s) => s.trim()) : []),
        ].filter((s) => s !== '');
        add(name, r[at] ?? '', alt);
      } else if (h[0] === 'Имя') {
        // Name | section 1 | section 2
        add(r[0] ?? '', r[1] ?? '');
        add(r[0] ?? '', r[2] ?? '');
      } else {
        // CD40106: inverter | input (TI) | № | output (TI) | №; the last row holds the supply pins.
        for (const [nameAt, numberAt] of [
          [1, 2],
          [3, 4],
        ] as const) {
          const m = /^(?:Земля )?(\S+)(?: \((\w)\))?$/.exec(r[nameAt] ?? '');
          if (!m) throw new Error(`CATALOG.md §4.6: cannot read "${r[nameAt] ?? ''}"`);
          add(m[1] ?? '', r[numberAt] ?? '', m[2] ? [m[2]] : []);
        }
      }
    }
    out[chip] = pins.sort((a, b) => a.number - b.number);
  }
  return out;
}

/** §5: board markings of every module, by group label («Питание», «Цифровые», …). */
export function moduleTables(md: string): Record<string, Record<string, string[]>> {
  const out: Record<string, Record<string, string[]>> = {};
  const parts = section(md, /^## 5\./)
    .split(/^### /m)
    .slice(1);
  for (const part of parts) {
    const name = /^5\.\d+\. (.+?)(?: [◐⚠].*)?$/m.exec(part)?.[1];
    const line = part.split('\n').find((l) => l.startsWith('Питание:'));
    if (!name || !line) throw new Error('CATALOG.md §5: heading or pin line missing');
    const groups: Record<string, string[]> = {};
    for (const g of line.split(/\.\s+|\.$/)) {
      const [label, list] = g.split(': ');
      if (!label || !list) continue;
      groups[label] = list.split(', ').flatMap((raw) => {
        const item = raw.replace(/\s*\(.*\)$/, '');
        const range = /^([A-Z]+)(\d+)–[A-Z]+(\d+)$/.exec(item);
        if (range) {
          const [, p = '', a = '0', b = '0'] = range;
          return Array.from(
            { length: Number(b) - Number(a) + 1 },
            (_, i) => `${p}${Number(a) + i}`,
          );
        }
        return [/^\d+$/.test(item) ? `${label}${item}` : item];
      });
    }
    out[name] = groups;
  }
  return out;
}

export const readCatalogMd = (): string => readFileSync('docs/CATALOG.md', 'utf8');
