/**
 * 2D affine matrix in the PDF/SVG convention:
 *   x' = a·x + c·y + e
 *   y' = b·x + d·y + f
 * Coordinates are page coordinates with Y pointing down.
 */
export interface Matrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type QuarterTurn = 0 | 90 | 180 | 270;

export const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function translate(x: number, y: number): Matrix {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

export function scale(sx: number, sy: number = sx): Matrix {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
}

const COS: Record<QuarterTurn, number> = { 0: 1, 90: 0, 180: -1, 270: 0 };
const SIN: Record<QuarterTurn, number> = { 0: 0, 90: 1, 180: 0, 270: -1 };

/**
 * Rotation by a quarter turn. With Y down, positive angles turn clockwise on the page:
 * rotate(90) maps (1, 0) → (0, 1), i.e. "right" becomes "down". Entries are exact integers.
 */
export function rotate(turn: QuarterTurn): Matrix {
  const cos = COS[turn];
  const sin = SIN[turn];
  return { a: cos, b: sin, c: sin === 0 ? 0 : -sin, d: cos, e: 0, f: 0 };
}

/** Mirror across the vertical axis: x → −x (flip left↔right). */
export const MIRROR_X: Matrix = { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 };
/** Mirror across the horizontal axis: y → −y (flip top↔bottom). */
export const MIRROR_Y: Matrix = { a: 1, b: 0, c: 0, d: -1, e: 0, f: 0 };

/** Adding +0 turns -0 into 0, so exact comparisons and serialisation stay stable. */
const z = (v: number): number => v + 0;

/** Product `outer · inner`: the result applies `inner` first, then `outer`. */
export function multiply(outer: Matrix, inner: Matrix): Matrix {
  return {
    a: z(outer.a * inner.a + outer.c * inner.b),
    b: z(outer.b * inner.a + outer.d * inner.b),
    c: z(outer.a * inner.c + outer.c * inner.d),
    d: z(outer.b * inner.c + outer.d * inner.d),
    e: z(outer.a * inner.e + outer.c * inner.f + outer.e),
    f: z(outer.b * inner.e + outer.d * inner.f + outer.f),
  };
}

/** Compose transforms in application order: `compose(m1, m2, m3)` applies m1, then m2, then m3. */
export function compose(...steps: Matrix[]): Matrix {
  return steps.reduce((acc, m) => multiply(m, acc), IDENTITY);
}

export function apply(m: Matrix, p: Point): Point {
  return { x: z(m.a * p.x + m.c * p.y + m.e), y: z(m.b * p.x + m.d * p.y + m.f) };
}

/** Apply only the linear part (directions, offsets). */
export function applyLinear(m: Matrix, p: Point): Point {
  return { x: z(m.a * p.x + m.c * p.y), y: z(m.b * p.x + m.d * p.y) };
}

export function invert(m: Matrix): Matrix {
  const det = m.a * m.d - m.b * m.c;
  if (det === 0) throw new Error('Matrix is not invertible');
  const a = m.d / det;
  const b = -m.b / det;
  const c = -m.c / det;
  const d = m.a / det;
  return { a, b, c, d, e: -(a * m.e + c * m.f), f: -(b * m.e + d * m.f) };
}

export interface Placement {
  readonly x: number;
  readonly y: number;
  readonly rotation: QuarterTurn;
  readonly mirror: boolean;
}

/** Part placement (ADR-002): mirror → rotate → translate. */
export function placement(p: Placement): Matrix {
  return compose(p.mirror ? MIRROR_X : IDENTITY, rotate(p.rotation), translate(p.x, p.y));
}

export function matrixEquals(m: Matrix, n: Matrix, eps = 0): boolean {
  return (
    Math.abs(m.a - n.a) <= eps &&
    Math.abs(m.b - n.b) <= eps &&
    Math.abs(m.c - n.c) <= eps &&
    Math.abs(m.d - n.d) <= eps &&
    Math.abs(m.e - n.e) <= eps &&
    Math.abs(m.f - n.f) <= eps
  );
}
