import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { loadTestFonts } from '../test-support/fonts.ts';
import { LAB_TEXTS } from '../lab/lab-scene.ts';
import {
  breakParagraph,
  layoutBlock,
  layoutLabel,
  lineWidth as measure,
  shapeLine,
} from './index.ts';

const { regular, bold } = loadTestFonts();
const SIZE = 350; // 3.5 mm em size

const SAMPLES = [
  LAB_TEXTS.question,
  LAB_TEXTS.questionLv,
  LAB_TEXTS.ohm,
  LAB_TEXTS.micro,
  LAB_TEXTS.latvian,
];
const PARAGRAPH = LAB_TEXTS.paragraph;

describe('font', () => {
  it('loads Noto Sans Regular and Bold', () => {
    expect(regular.postscriptName).toBe('NotoSans-Regular');
    expect(bold.postscriptName).toBe('NotoSans-Bold');
    expect(regular.unitsPerEm).toBe(1000);
  });

  it('has a real glyph for every character of the test strings (no .notdef)', () => {
    for (const face of [regular, bold])
      for (const s of SAMPLES) {
        const line = shapeLine(face, s, SIZE);
        for (const g of line.glyphs) expect(g.id, `${face.id} "${g.text}" in "${s}"`).not.toBe(0);
      }
  });

  it('maps one character to one glyph (ligatures off)', () => {
    for (const s of [...SAMPLES, 'office fluffy ffi']) {
      const line = shapeLine(regular, s, SIZE);
      expect(line.glyphs.map((g) => g.text).join('')).toBe(s);
    }
  });
});

describe('normalisation', () => {
  it('decomposed Latvian letters become the precomposed glyphs (NFC)', () => {
    const nfd = 'g\u0327 K\u0327 a\u0304 s\u030c'; // ģ Ķ ā š
    const line = shapeLine(regular, nfd, SIZE);
    expect(line.text).toBe('ģ Ķ ā š');
    expect(line.glyphs.map((g) => g.id)).toEqual(
      shapeLine(regular, 'ģ Ķ ā š', SIZE).glyphs.map((g) => g.id),
    );
  });
});

describe('measure', () => {
  it('scales linearly with size', () => {
    const a = measure(regular, 'Как работает эта схема?', 350);
    const b = measure(regular, 'Как работает эта схема?', 700);
    expect(b).toBeCloseTo(2 * a, 9);
  });

  it('applies kerning (AV narrower than A+V)', () => {
    const pair = measure(regular, 'AV', 1000);
    const apart = measure(regular, 'A', 1000) + measure(regular, 'V', 1000);
    expect(pair).toBeLessThan(apart);
  });

  it('bold is wider than regular', () => {
    expect(measure(bold, 'Как работает', SIZE)).toBeGreaterThan(
      measure(regular, 'Как работает', SIZE),
    );
  });

  it('glyph positions add up to the line width', () => {
    const line = shapeLine(regular, 'Kā darbojas šī shēma?', SIZE);
    const last = line.glyphs.at(-1);
    expect(last).toBeDefined();
    expect(last!.x + last!.advance).toBeCloseTo(line.width, 9);
  });
});

describe('breakParagraph / layoutBlock', () => {
  it('paragraph of ~300 characters in an 80 mm block', () => {
    expect(PARAGRAPH.length).toBeGreaterThanOrEqual(280);
    const block = layoutBlock(regular, PARAGRAPH, {
      width: 8000,
      size: SIZE,
      lineHeight: 1.3,
      align: 'left',
    });
    expect(block.lines.length).toBeGreaterThan(3);
    expect(block.overflow).toBe(false);
    for (const l of block.lines) expect(l.width).toBeLessThanOrEqual(8000);
    // Joining the lines with spaces gives back the text.
    expect(block.lines.map((l) => l.text).join(' ')).toBe(PARAGRAPH);
    // Greedy: the next word would not have fitted on any line.
    for (let i = 0; i + 1 < block.lines.length; i++) {
      const nextWord = block.lines[i + 1]!.text.split(' ')[0]!;
      expect(measure(regular, `${block.lines[i]!.text} ${nextWord}`, SIZE)).toBeGreaterThan(8000);
    }
  });

  it('line pitch and baselines', () => {
    const block = layoutBlock(regular, 'a\nb\nc', {
      width: 8000,
      size: 400,
      lineHeight: 1.5,
      align: 'left',
    });
    expect(block.lines.map((l) => l.text)).toEqual(['a', 'b', 'c']);
    expect(block.lines[1]!.y - block.lines[0]!.y).toBeCloseTo(600, 9);
    expect(block.height).toBeCloseTo(1800, 9);
    expect(block.lines[0]!.y).toBeGreaterThan(0);
    expect(block.lines[0]!.y).toBeLessThan(600);
  });

  it('centre alignment', () => {
    const block = layoutBlock(regular, 'Как работает эта схема?', {
      width: 8000,
      size: SIZE,
      lineHeight: 1.3,
      align: 'center',
    });
    const l = block.lines[0]!;
    expect(l.x).toBeCloseTo((8000 - l.width) / 2, 9);
  });

  it('breaks a long word by characters', () => {
    const word = 'Электролитическийконденсатор';
    const lines = breakParagraph(regular, word, SIZE, 2000);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(word);
    for (const l of lines) expect(measure(regular, l, SIZE)).toBeLessThanOrEqual(2000);
  });

  it('empty text and empty paragraphs keep their lines', () => {
    expect(breakParagraph(regular, '', SIZE, 1000)).toEqual(['']);
    const block = layoutBlock(regular, 'a\n\nb', {
      width: 8000,
      size: SIZE,
      lineHeight: 1.3,
      align: 'left',
    });
    expect(block.lines.map((l) => l.text)).toEqual(['a', '', 'b']);
  });

  it('a block narrower than one glyph reports overflow', () => {
    const block = layoutBlock(regular, 'Ж', {
      width: 10,
      size: SIZE,
      lineHeight: 1.3,
      align: 'left',
    });
    expect(block.overflow).toBe(true);
  });

  it('property: no line exceeds the width unless it is one glyph; text is preserved', () => {
    const word = fc.stringMatching(/^[a-zа-яāčēģīķļņšūž]{1,25}$/);
    fc.assert(
      fc.property(
        fc.array(word, { minLength: 1, maxLength: 30 }),
        fc.integer({ min: 300, max: 12000 }),
        (words, width) => {
          const text = words.join(' ');
          const lines = breakParagraph(regular, text, SIZE, width);
          for (const l of lines) {
            if ([...l].length > 1) expect(measure(regular, l, SIZE)).toBeLessThanOrEqual(width);
          }
          expect(lines.join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''));
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('layoutLabel', () => {
  it('anchors left, centre and right', () => {
    const w = measure(regular, 'R1', SIZE);
    expect(layoutLabel(regular, 'R1', SIZE, 'left').x).toBe(0);
    expect(layoutLabel(regular, 'R1', SIZE, 'center').x).toBeCloseTo(-w / 2, 9);
    expect(layoutLabel(regular, 'R1', SIZE, 'right').x).toBeCloseTo(-w, 9);
  });
});
