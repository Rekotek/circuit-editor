import type { ElementSet } from '../catalog/index.ts';
import type { SymbolDef } from '../model/symbol.ts';
import {
  applyLinear,
  placement,
  type Placement,
  type Point,
  type QuarterTurn,
} from '../units/index.ts';

/**
 * Where each element of a set lands (ADR-041): its offset from the cursor turns and mirrors with
 * the tool, as a pin of one part would, so the set keeps its shape in any orientation.
 */
export function setPlacements(
  set: ElementSet,
  at: Point,
  rotation: QuarterTurn,
  mirror: boolean,
): { sym: SymbolDef; at: Placement }[] {
  const m = placement({ x: 0, y: 0, rotation, mirror });
  return set.elements.map((e) => {
    const d = applyLinear(m, { x: e.dx, y: e.dy });
    // `+ 0` turns -0 into 0: a coordinate must be a plain integer.
    return { sym: e.sym, at: { x: at.x + d.x + 0, y: at.y + d.y + 0, rotation, mirror } };
  });
}
