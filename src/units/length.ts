/**
 * Lengths in the model are integers in hundredths of a millimetre (ADR-002).
 * `Hmm` is a plain number alias: arithmetic stays simple, `isHmm` guards the invariant.
 */
export type Hmm = number;

/** Hundredths of a millimetre per millimetre. */
export const HMM_PER_MM = 100;
/** PDF points per millimetre: 72 pt per inch, 25.4 mm per inch. */
export const PT_PER_MM = 72 / 25.4;
/** PDF points per hundredth of a millimetre. */
export const PT_PER_HMM = PT_PER_MM / HMM_PER_MM;

export function isHmm(value: number): value is Hmm {
  return Number.isSafeInteger(value);
}

/** Millimetres → hundredths, rounded to the nearest integer. */
export function mmToHmm(mm: number): Hmm {
  const v = Math.round(mm * HMM_PER_MM);
  return v === 0 ? 0 : v; // normalise -0
}

export function hmmToMm(hmm: number): number {
  return hmm / HMM_PER_MM;
}

export function hmmToPt(hmm: number): number {
  return hmm * PT_PER_HMM;
}

export function ptToHmm(pt: number): number {
  return pt / PT_PER_HMM;
}

export function mmToPt(mm: number): number {
  return mm * PT_PER_MM;
}

export function ptToMm(pt: number): number {
  return pt / PT_PER_MM;
}
