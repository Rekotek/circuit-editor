import type { SymbolDef } from '../model/symbol.ts';
import type { Clip } from '../model/clipboard.ts';
import { pasteClip } from '../model/clipboard.ts';
import { newDocument, type Doc, type Wire, type WireEnd } from '../model/document.ts';
import type { PartScale } from '../model/part-size.ts';
import { endPosition, pinAxis, pinPosition } from '../model/geometry.ts';
import type { EndMove } from '../model/reroute.ts';
import { idsOf, type Selection } from '../model/selection.ts';
import { nodeEnds, normalizeTopology } from '../model/topology.ts';
import { isHmm, type Point } from '../units/index.ts';
import { CommandError, removeParts, rerouteWires, setPartScale, type Command } from './commands.ts';

/**
 * Move the selection by (dx, dy) as one command. Selected parts, text blocks, the parts list
 * and the free ends of selected wires move; a node moves when each of its wires is selected or
 * leads to a pin of a selected part or to a node that moves (ADR-028).
 * Every other wire end stays, and wires are re-routed by the rule of SPEC §2.4, so no
 * connection is lost. A zero offset returns the same document.
 */
export function moveSelection(sel: Selection, dx: number, dy: number): Command {
  return (doc) => {
    if (dx === 0 && dy === 0) return doc;
    if (!isHmm(dx) || !isHmm(dy)) throw new CommandError('bad-value', 'Offset must be integer');
    const partIds = idsOf(sel, 'part');
    const wireIds = idsOf(sel, 'wire');
    const textIds = idsOf(sel, 'text');
    const shift = <T extends Point>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });

    const movedNodes = groupNodes(doc, partIds, wireIds);

    const moved: Doc = {
      ...doc,
      parts: doc.parts.map((p) => (partIds.has(p.id) ? shift(p) : p)),
      nodes: doc.nodes.map((n) => (movedNodes.has(n.id) ? { ...n, at: shift(n.at) } : n)),
      texts: doc.texts.map((t) => (textIds.has(t.id) ? shift(t) : t)),
      bom: sel.some((s) => s.kind === 'bom') ? shift(doc.bom) : doc.bom,
    };
    const endMove = (e: WireEnd, w: Wire): EndMove | null => {
      switch (e.kind) {
        case 'pin': {
          if (!partIds.has(e.part)) return null;
          const part = moved.parts.find((p) => p.id === e.part);
          if (!part) return null;
          return { to: pinPosition(moved, part, e.pin), axis: pinAxis(moved, part, e.pin) };
        }
        case 'node':
          return movedNodes.has(e.node) ? { to: shift(endPosition(doc, e)), axis: null } : null;
        case 'free':
          return wireIds.has(w.id) ? { to: shift(e.at), axis: null } : null;
      }
    };
    const result = rerouteWires(doc, moved, endMove, movedNodes);
    // Nothing in the selection can move (a wire held by two pins): no change, no history step.
    const movedSomething =
      result.rerouted ||
      doc.parts.some((p) => partIds.has(p.id)) ||
      doc.texts.some((t) => textIds.has(t.id)) ||
      (doc.bom.visible && sel.some((s) => s.kind === 'bom'));
    return movedSomething ? result.doc : doc;
  };
}

/**
 * Nodes that move with the selection: every wire at the node is selected, or its other end is a
 * pin of a selected part or another such node. Found by growing the set until it stops changing,
 * so a node held by anything that stays (a free end, a part left behind) stays too.
 */
function groupNodes(
  doc: Doc,
  partIds: ReadonlySet<string>,
  wireIds: ReadonlySet<string>,
): Set<string> {
  const ends = [...nodeEnds(doc)].filter(([, list]) => list.length > 0);
  const moved = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [id, list] of ends) {
      if (moved.has(id)) continue;
      const goes = list.every(({ wire, side }) => {
        if (wireIds.has(wire.id)) return true;
        const far = wire[side === 'a' ? 'b' : 'a'];
        return (
          (far.kind === 'pin' && partIds.has(far.part)) ||
          (far.kind === 'node' && (far.node === id || moved.has(far.node)))
        );
      });
      if (goes) {
        moved.add(id);
        grew = true;
      }
    }
  }
  return moved;
}

/**
 * Delete the selection: parts (wires that met on one of their pins stay connected, a single
 * wire gets a free end: `removeParts`), wires, text blocks;
 * the parts list is hidden. Nodes are normalised afterwards.
 */
export function deleteSelection(sel: Selection): Command {
  return (doc) => {
    if (sel.length === 0) return doc;
    const partIds = idsOf(sel, 'part');
    const wireIds = idsOf(sel, 'wire');
    const textIds = idsOf(sel, 'text');
    return normalizeTopology({
      ...removeParts(
        doc,
        partIds,
        doc.wires.filter((w) => !wireIds.has(w.id)),
      ),
      texts: doc.texts.filter((t) => !textIds.has(t.id)),
      bom: sel.some((s) => s.kind === 'bom') ? { ...doc.bom, visible: false } : doc.bom,
    });
  };
}

/**
 * The clip at another part size (ADR-031): its wires follow their pins as in `setPartScale`.
 * Throws CommandError `parts-crowded` when a wire would collapse.
 */
export function clipAtScale(clip: Clip, scale: PartScale): Clip {
  if (clip.partScale === scale) return clip;
  const base = newDocument();
  const piece: Doc = {
    ...base,
    style: { ...base.style, partScale: clip.partScale },
    symbols: clip.symbols,
    parts: clip.parts,
    wires: clip.wires,
    nodes: clip.nodes,
  };
  const out = setPartScale(scale)(piece);
  return { ...clip, parts: out.parts, wires: out.wires, nodes: out.nodes, partScale: scale };
}

/** Paste a clip as one command, at the document's part size. */
export function paste(
  clip: Clip,
  offset: Point,
  newId: () => string,
  elementsOf?: (sym: SymbolDef) => readonly SymbolDef[],
): Command {
  return (doc) =>
    pasteClip(doc, clipAtScale(clip, doc.style.partScale), offset, newId, elementsOf).doc;
}
