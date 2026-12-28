import type { Doc, WireEnd } from '../model/document.ts';
import { pinAxis, pinPosition } from '../model/geometry.ts';
import type { EndMove } from '../model/reroute.ts';
import type { SymbolDef } from '../model/symbol.ts';
import { CommandError, rerouteWires, type Command } from './commands.ts';

/** The catalog's current definition of a symbol id; undefined when the catalog has none. */
export type Latest = (id: string) => SymbolDef | undefined;

/** Snapshots of the document that the catalog has a newer version of (SPEC §5, the author 2026-11-23). */
export function outdatedSymbols(doc: Doc, latest: Latest): string[] {
  return Object.keys(doc.symbols)
    .filter((id) => {
      const next = latest(id);
      const now = doc.symbols[id];
      return next !== undefined && now !== undefined && next.version > now.version;
    })
    .sort();
}

/** Put one newer definition in place; wires on its pins follow their pins (SPEC §2.4). */
function updateOne(doc: Doc, next: SymbolDef): Doc {
  const users = new Set(doc.parts.filter((p) => p.symbol === next.id).map((p) => p.id));
  const pins = new Set(next.pins.map((p) => p.id));
  for (const w of doc.wires)
    for (const e of [w.a, w.b])
      if (e.kind === 'pin' && users.has(e.part) && !pins.has(e.pin))
        throw new CommandError('bad-value', `${next.id} has no pin ${e.pin}`);
  const moved: Doc = { ...doc, symbols: { ...doc.symbols, [next.id]: next } };
  const endMove = (e: WireEnd): EndMove | null => {
    if (e.kind !== 'pin' || !users.has(e.part)) return null;
    const part = moved.parts.find((p) => p.id === e.part);
    return part ? { to: pinPosition(moved, part, e.pin), axis: pinAxis(moved, part, e.pin) } : null;
  };
  return rerouteWires(doc, moved, endMove).doc;
}

/**
 * Bring the document's symbols up to the catalog's versions. A symbol whose wires cannot follow
 * (a wired pin is gone, a wire would collapse) keeps its old version and is reported back.
 */
export function planSymbolUpdate(
  doc: Doc,
  latest: Latest,
): { doc: Doc; updated: string[]; kept: string[] } {
  const updated: string[] = [];
  const kept: string[] = [];
  let next = doc;
  for (const id of outdatedSymbols(doc, latest)) {
    const sym = latest(id);
    if (!sym) continue;
    try {
      next = updateOne(next, sym);
      updated.push(id);
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
      kept.push(id);
    }
  }
  return { doc: next, updated, kept };
}

export function updateSymbols(latest: Latest): Command {
  return (doc) => planSymbolUpdate(doc, latest).doc;
}
