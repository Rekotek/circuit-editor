import { getSymbol } from '../catalog/index.ts';
import { parseSymbol, type SymbolDef } from '../model/symbol.ts';
import buttonV1 from './symbols/button-no-v1.json' with { type: 'json' };
import attiny85v1 from './symbols/ic-attiny85-v1.json' with { type: 'json' };
import ne555v1 from './symbols/ic-ne555-v1.json' with { type: 'json' };
import { addPart, setValue, type Command } from '../commands/commands.ts';
import { addText, setBom, setSubtitle, setTitle } from '../commands/sheet.ts';
import { connectWire, placeJunction, type WireTarget } from '../commands/wires.ts';
import { newDocument, PLAIN_TEXT, type Doc } from '../model/document.ts';
import { wirePoints } from '../model/geometry.ts';
import { passesThrough } from '../model/topology.ts';
import type { Point, QuarterTurn } from '../units/index.ts';

/** A wire end in an example: a pin as `'R1.2'`, or a point on a wire already drawn (a T-branch). */
export type End = string | { readonly tee: Point };

/**
 * Builds an example document with the editor's own commands, so an example is something the
 * author could have drawn by hand: T-branches split wires, the node tool joins a crossing.
 * Ids are counted, not random: the same example is the same document every time.
 */
export class Builder {
  doc: Doc = newDocument();
  private n = 0;
  private readonly id = (): string => `e${++this.n}`;

  private run(c: Command): this {
    this.doc = c(this.doc);
    return this;
  }

  title(title: string, subtitle = ''): this {
    return this.run(setTitle(title)).run(setSubtitle(subtitle));
  }

  /**
   * Place a part; `name` is its id in the document and how wires refer to it. For a part with a
   * designator it must be that designator, so parts are placed in numbering order.
   */
  /**
   * The examples are already in the published database (migration 0002) as they were built
   * then: they keep the symbol versions they were made with, whatever the catalog has since.
   */
  private static readonly PINNED: Readonly<Record<string, SymbolDef>> = {
    'ic-ne555': parseSymbol(ne555v1),
    'button-no': parseSymbol(buttonV1),
    'ic-attiny85': parseSymbol(attiny85v1),
  };

  part(
    name: string,
    symbol: string,
    x: number,
    y: number,
    rotation: QuarterTurn = 0,
    value?: string,
    mirror = false,
  ): this {
    const sym = Builder.PINNED[symbol] ?? getSymbol(symbol);
    this.run(addPart(sym, { x, y, rotation, mirror }, name));
    // The id doubles as the designator the editor gives the part: wires and texts can rely on it.
    const designator = this.doc.parts.at(-1)?.designator;
    if (designator !== null && designator !== name)
      throw new Error(`Example part ${name} got the designator ${String(designator)}`);
    return value === undefined ? this : this.run(setValue(name, value));
  }

  private target(end: End): WireTarget {
    if (typeof end === 'string') {
      const [part = '', pin = ''] = end.split('.');
      return { kind: 'pin', part, pin };
    }
    const wire = this.doc.wires.find((w) => passesThrough(wirePoints(this.doc, w), end.tee));
    if (!wire) throw new Error(`No wire passes through ${end.tee.x}, ${end.tee.y}`);
    return { kind: 'wire', wire: wire.id, at: end.tee };
  }

  /** A wire from `a` to `b` through the corner points. */
  wire(a: End, b: End, ...bends: readonly (readonly [number, number])[]): this {
    return this.run(
      connectWire(
        {
          id: this.id(),
          a: this.target(a),
          b: this.target(b),
          bends: bends.map(([x, y]) => ({ x, y })),
        },
        this.id,
      ),
    );
  }

  /** The «Узел» tool on a crossing. */
  junction(x: number, y: number): this {
    return this.run(placeJunction({ x, y }, this.id));
  }

  text(x: number, y: number, w: number, h: number, text: string): this {
    return this.run(addText({ id: this.id(), x, y, w, h, text, ...PLAIN_TEXT }));
  }

  bom(x: number, y: number, w: number): this {
    return this.run(setBom({ visible: true, x, y, w }));
  }
}

/** A point on a wire for a T-branch. */
export const tee = (x: number, y: number): End => ({ tee: { x, y } });
