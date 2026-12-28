import { validDocument } from './contract.ts';
import type { SyncEngine } from './sync.ts';

/** Where the stage 1–2 draft is read from and removed (IdbCache). */
export interface LegacyDraftSource {
  legacyDraft(): Promise<unknown>;
  deleteLegacyDraft(): Promise<void>;
}

/**
 * The single draft of stages 1–2 becomes a document of the list, once. An empty draft is
 * just removed; a draft that is not a valid document is left alone (nothing is lost).
 * Returns the id of the new document.
 */
export async function adoptLegacyDraft(
  source: LegacyDraftSource,
  engine: SyncEngine,
): Promise<string | null> {
  const raw = await source.legacyDraft();
  if (raw === undefined || raw === null) return null;
  let id: string | null = null;
  try {
    const doc = validDocument(raw);
    const hasContent =
      doc.parts.length + doc.wires.length + doc.texts.length + doc.bom.manual.length > 0;
    if (hasContent) id = await engine.createLocal(doc);
  } catch (e) {
    console.warn('The old draft is not a valid document, left as it is', e);
    return null;
  }
  await source.deleteLegacyDraft();
  return id;
}
