import boldUrl from '../../assets/fonts/NotoSans-Bold.ttf?url';
import boldItalicUrl from '../../assets/fonts/NotoSans-BoldItalic.ttf?url';
import italicUrl from '../../assets/fonts/NotoSans-Italic.ttf?url';
import regularUrl from '../../assets/fonts/NotoSans-Regular.ttf?url';
import { createFontSet, type FontId, type FontSet } from '../text/index.ts';

export const FONT_URLS: Readonly<Record<FontId, string>> = {
  regular: regularUrl,
  bold: boldUrl,
  italic: italicUrl,
  boldItalic: boldItalicUrl,
};

let pending: Promise<FontSet> | undefined;

async function bytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Fetch and parse the font files once (browser). */
export function loadFonts(): Promise<FontSet> {
  pending ??= Promise.all([
    bytes(FONT_URLS.regular),
    bytes(FONT_URLS.bold),
    bytes(FONT_URLS.italic),
    bytes(FONT_URLS.boldItalic),
  ]).then(([regular, bold, italic, boldItalic]) =>
    createFontSet({ regular, bold, italic, boldItalic }),
  );
  return pending;
}
