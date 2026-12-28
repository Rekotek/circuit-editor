import { describe, expect, it } from 'vitest';
import { getSymbol } from '../catalog/index.ts';
import { addPart } from '../commands/commands.ts';
import { netsOf } from '../model/connectivity.ts';
import { DOC_SCHEMA_VERSION, parseDocument, type Doc } from '../model/document.ts';
import type { SymbolDef } from '../model/symbol.ts';
import { documentScene } from '../scene/index.ts';
import { circuitDoc, circuitDocV1, circuitWithNode, stage2Doc } from '../test-support/fixtures.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { BACKUP_FORMAT } from './contract.ts';
import { docFile, ExchangeError, parseBackupFile, parseDocFile, safeFileName } from './exchange.ts';

const fonts = loadTestFonts();
const scene = (doc: Doc) => JSON.stringify(documentScene(doc, fonts));
const nets = (doc: Doc) => JSON.stringify(netsOf(doc));
const roundTrip = (doc: Doc) => parseDocFile(JSON.stringify(docFile('d1', doc)));
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ExchangeError) return e.code;
    throw e;
  }
  return 'accepted';
};

describe('document file (ACCEPTANCE stage 3: «Экспорт/импорт»)', () => {
  it.each([
    ['stage 1 circuit', circuitDoc()],
    ['circuit with a junction', circuitWithNode()],
    ['stage 2 card: labels, texts, parts list, Latvian', { ...stage2Doc(), lang: 'lv' as const }],
  ])('%s: export → import gives the same scene and the same nets', (_name, doc) => {
    const back = roundTrip(doc);
    expect(back.id).toBe('d1');
    expect(back.doc).toEqual(doc);
    expect(scene(back.doc)).toBe(scene(doc));
    expect(nets(back.doc)).toBe(nets(doc));
  });

  it('a stored document parses back equal to the original', () => {
    const d = stage2Doc();
    expect(parseDocument(structuredClone(d))).toEqual(d);
  });

  it('a file with a version 1 document is migrated on import', () => {
    const d = circuitDoc();
    const v1 = circuitDocV1();
    const back = parseDocFile(
      JSON.stringify({ format: 'ecde-document', version: 1, id: 'old', document: v1 }),
    );
    expect(back.doc.schema).toBe(DOC_SCHEMA_VERSION);
    expect(nets(back.doc)).toBe(nets(d));
  });

  it('refuses what is not a document file, with a reason', () => {
    expect(code(() => parseDocFile('{"format": "ecde-docu'))).toBe('not-json');
    expect(code(() => parseDocFile(''))).toBe('not-json');
    expect(code(() => parseDocFile('[1, 2, 3]'))).toBe('not-document-file');
    expect(code(() => parseDocFile(JSON.stringify(circuitDoc())))).toBe('not-document-file');
    expect(
      code(() => parseDocFile(JSON.stringify({ ...docFile('d1', circuitDoc()), version: 2 }))),
    ).toBe('not-document-file');
    const future = { ...circuitDoc(), schema: 99 };
    expect(code(() => parseDocFile(JSON.stringify(docFile('d1', future as unknown as Doc))))).toBe(
      'bad-document',
    );
    const d = circuitDoc();
    const dangling = { ...d, parts: d.parts.filter((p) => p.id !== 'hl1') };
    expect(code(() => parseDocFile(JSON.stringify(docFile('d1', dangling))))).toBe('bad-document');
  });
});

describe('symbol snapshots (ACCEPTANCE stage 3: «Старый символ»)', () => {
  // The catalog moved on to version 2 of the lamp: another outline, another pin position.
  const lampV1 = getSymbol('lamp');
  const lampV2: SymbolDef = {
    ...lampV1,
    version: lampV1.version + 1,
    graphics: lampV1.graphics.slice(0, 1),
    pins: lampV1.pins.map((p) => ({ ...p, at: { x: p.at.x, y: p.at.y + 250 } })),
  };

  it('a document keeps drawing its own snapshot, before and after export → import', () => {
    const old = circuitDoc();
    expect(old.symbols.lamp).toEqual(lampV1);
    const withNewCatalog: Doc = { ...old, symbols: { ...old.symbols, lamp: lampV2 } };
    // The two versions really differ on the sheet…
    expect(scene(withNewCatalog)).not.toBe(scene(old));
    // …and the old document is drawn by its snapshot, whatever the catalog says now.
    const back = roundTrip(old).doc;
    expect(back.symbols.lamp).toEqual(lampV1);
    expect(scene(back)).toBe(scene(old));
    expect(nets(back)).toBe(nets(old));
  });

  it('placing the newer catalog symbol into an old document does not replace its snapshot', () => {
    const old = circuitDoc();
    const next = addPart(lampV2, { x: 2500, y: 2500, rotation: 0, mirror: false }, 'hl2')(old);
    expect(next.symbols.lamp).toEqual(lampV1);
    const withoutNew = { ...next, parts: next.parts.filter((p) => p.id !== 'hl2') };
    expect(scene(withoutNew)).toBe(scene(old));
  });
});

describe('backup file', () => {
  const backup = (documents: unknown[]) =>
    JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: 'now', themes: [], documents });
  const entry = (body: unknown) => ({
    id: 'd1',
    themeId: null,
    createdAt: '2026-11-22T10:00:00.000Z',
    updatedAt: '2026-11-22T10:00:00.000Z',
    body,
  });

  it('is accepted when every document is valid', () => {
    expect(
      parseBackupFile(backup([entry(circuitDoc()), entry(stage2Doc())])).documents,
    ).toHaveLength(2);
    expect(parseBackupFile(backup([])).documents).toEqual([]);
  });

  it('is refused as a whole when it is cut off, foreign, or holds one bad document', () => {
    expect(code(() => parseBackupFile(backup([entry(circuitDoc())]).slice(0, -20)))).toBe(
      'not-json',
    );
    expect(code(() => parseBackupFile(JSON.stringify(docFile('d1', circuitDoc()))))).toBe(
      'not-backup-file',
    );
    expect(code(() => parseBackupFile(backup([entry(circuitDoc()), entry({ schema: 2 })])))).toBe(
      'bad-document',
    );
  });
});

describe('file names', () => {
  it('drops the characters Windows and macOS do not allow', () => {
    expect(safeFileName('Мигалка: NE555 / 2 <тест>?')).toBe('Мигалка NE555 2 тест');
    expect(safeFileName('Ķēde ar diodi')).toBe('Ķēde ar diodi');
    expect(safeFileName(' /// ')).toBe('ecde');
  });
});
