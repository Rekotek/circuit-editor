import { describe, expect, it } from 'vitest';
import { CATALOG } from './index.ts';
import { searchCatalog, searchSections } from './search.ts';

const ids = (q: string): string[] => searchCatalog(q).map((s) => s.id);

describe('catalog search (SPEC §2.2)', () => {
  it('an empty query is the whole catalog in its order', () => {
    expect(searchCatalog('')).toEqual([...CATALOG]);
    expect(searchCatalog('   ')).toEqual([...CATALOG]);
  });

  it('finds by Russian and Latvian name, in any case', () => {
    expect(ids('лампочка')).toEqual(['lamp']);
    expect(ids('ЛАМПОЧКА')).toEqual(['lamp']);
    expect(ids('spuldze')).toEqual(['lamp']);
    expect(ids('pīkstulis')).toEqual(['buzzer']);
    expect(ids('PĪKSTULIS')).toEqual(['buzzer']);
    expect(ids('ķēdes')).toEqual(['net-label']);
  });

  it('finds by the synonyms the stage names', () => {
    for (const q of ['пищалка', 'зуммер', 'buzzer']) expect(ids(q), q).toEqual(['buzzer']);
    expect(ids('555')).toEqual(['ic-ne555', 'ic-ne555-mono', 'ic-ne555-bistable']);
    expect(ids('таймер')).toEqual([
      'ic-ne555',
      'ic-ne555-mono',
      'ic-ne555-bistable',
      'ic-ne556-1',
      'ic-ne556-mono-1',
      'ic-ne556-bistable-1',
    ]);
    // NE555 by its mode (the author, 2026-11-26).
    expect(ids('мигалка')).toEqual(['ic-ne555', 'ic-ne556-1']);
    expect(ids('одновибратор')).toEqual(['ic-ne555-mono', 'ic-ne556-mono-1']);
    expect(ids('555 триггер')).toEqual(['ic-ne555-bistable']);
    expect(ids('556 триггер')).toEqual(['ic-ne556-bistable-1']);
    // A chip drawn by elements (ADR-018) is found as its elements: the flip-flop and the supply.
    expect(ids('4013')).toEqual(['ic-cd4013-1']);
    // LM386 in both drawings (the author, 2026-11-28), by TI pin names too.
    expect(ids('386')).toEqual(['ic-lm386', 'ic-lm386-20']);
    expect(ids('усилитель')).toEqual(['ic-lm386', 'ic-lm386-20']);
    expect(ids('bypass')).toEqual(['ic-lm386', 'ic-lm386-20']);
    expect(ids('gain')).toEqual(['ic-lm386']);
  });

  it('finds an IC by pin names: the drawn ones and the other makers’', () => {
    // NXP names of the 74HC595.
    for (const q of ['SHCP', 'STCP', 'Q7S', 'MR', 'DS']) expect(ids(q), q).toContain('ic-74hc595');
    expect(ids('SHCP')).toEqual(['ic-74hc595']);
    expect(ids('srclk')).toEqual(['ic-74hc595']);
    // Alternate functions of the ATtiny85, TI names of the timers.
    expect(ids('MOSI')).toEqual(['ic-attiny85']);
    expect(ids('PCINT3')).toEqual(['ic-attiny85']);
    expect(ids('thres')).toEqual([
      'ic-ne555',
      'ic-ne555-mono',
      'ic-ne555-bistable',
      'ic-ne556-1',
      'ic-ne556-mono-1',
      'ic-ne556-bistable-1',
    ]);
    expect(ids('GPIO43')).toEqual(['mod-esp32-s3-supermini']);
  });

  it('finds by marking and by designator prefix', () => {
    expect(ids('1N4148')).toEqual(['diode-1n4148']);
    expect(ids('2n2907')).toEqual(['pnp']);
    expect(ids('IRLZ44N')).toEqual(['nmos-irlz44n']);
    expect(ids('VT')).toEqual(['npn', 'pnp', 'nmos-irlz44n']);
    expect(ids('SB')).toEqual(['button-no']);
  });

  it('needs every word of the query', () => {
    expect(ids('rgb катод')).toEqual(['led-rgb-cc']);
    expect(ids('arduino nano')).toEqual(['mod-arduino-nano']);
    expect(ids('резистор лампочка')).toEqual([]);
  });

  it('treats punctuation as plain text and never throws', () => {
    for (const q of ['(', '*', '~', '[a-z]+', '\\', '.*', '~OE'])
      expect(() => searchCatalog(q), q).not.toThrow();
    expect(ids('(зуммер)')).toEqual(['buzzer']);
    expect(ids('~OE')).toEqual(['ic-74hc595']);
    expect(searchCatalog('~')).toEqual([...CATALOG]);
    expect(ids("QH'")).toEqual(['ic-74hc595']);
  });

  it('keeps the section order and drops empty sections', () => {
    expect(searchSections('транзистор').map((s) => s.id)).toEqual(['semi']);
    // Microcontrollers are at the bottom with the modules (ADR-030).
    expect(searchSections('attiny85').map((s) => s.id)).toEqual(['module']);
    expect(searchSections('').map((s) => s.symbols.length)).toEqual([6, 8, 5, 5, 5, 12, 2, 4]);
    // The NE556 pair is a row of its own (ADR-041).
    expect(searchSections('').map((s) => s.entries.length)).toEqual([6, 8, 5, 5, 5, 13, 2, 4]);
  });

  it('finds the NE556 pair by its marking and its modes (ADR-041)', () => {
    const rows = (q: string) => searchSections(q).flatMap((s) => s.entries.map((e) => e.id));
    expect(rows('556')).toContain('ic-ne556-pair');
    expect(rows('одновибратор')).toContain('ic-ne556-pair');
    expect(rows('556 триггер')).not.toContain('ic-ne556-pair');
    expect(rows('транзистор')).not.toContain('ic-ne556-pair');
  });

  it('every IC name starts with its marking (the author, 2026-12-10)', () => {
    const ic = searchSections('').find((s) => s.id === 'ic')!;
    for (const e of ic.entries) expect(e.name.ru.split(' ')[0]).toMatch(/^(NE|CD|74|LM)\w+$/);
  });
});
