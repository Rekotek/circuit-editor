import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createFontSet, type FontSet } from '../text/font.ts';

const dir = fileURLToPath(new URL('../../assets/fonts/', import.meta.url));

let fonts: FontSet | undefined;

/** Font set read from assets/fonts (Node only: tests and scripts). */
export function loadTestFonts(): FontSet {
  const read = (name: string): Uint8Array =>
    new Uint8Array(readFileSync(`${dir}NotoSans-${name}.ttf`));
  fonts ??= createFontSet({
    regular: read('Regular'),
    bold: read('Bold'),
    italic: read('Italic'),
    boldItalic: read('BoldItalic'),
  });
  return fonts;
}
