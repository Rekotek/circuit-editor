/**
 * Strings the application puts on the card itself, by document language (SPEC §3, ADR-013).
 * The only file with generated card text: the author checks the translation here.
 */
export interface DocStrings {
  /** Heading of the parts list block. */
  readonly bomTitle: string;
  /** Text of a new text block. */
  readonly textPlaceholder: string;
}

export const DOC_STRINGS: Readonly<Record<'ru' | 'lv', DocStrings>> = {
  ru: { bomTitle: 'Компоненты и номиналы', textPlaceholder: 'Как работает эта схема?' },
  lv: { bomTitle: 'Komponentes un nominālvērtības', textPlaceholder: 'Kā darbojas šī shēma?' },
};
