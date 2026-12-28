import { renumbered } from '../model/renumber.ts';
import type { Command } from './commands.ts';

/** Number the parts in GOST order (ADR-037); one history step, none when already in order. */
export function renumberParts(): Command {
  return (doc) => {
    const next = renumbered(doc);
    if (doc.parts.every((p) => (next.get(p.id) ?? p.designator) === p.designator)) return doc;
    return {
      ...doc,
      parts: doc.parts.map((p) => {
        const designator = next.get(p.id);
        return designator === undefined ? p : { ...p, designator };
      }),
    };
  };
}
