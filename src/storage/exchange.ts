import type { Doc } from '../model/document.ts';
import {
  backupSchema,
  DOC_FILE_FORMAT,
  docFileSchema,
  validDocument,
  type Backup,
  type DocFile,
} from './contract.ts';

/** Why a file was not accepted (the interface has a message for each). */
export type ExchangeErrorCode =
  'not-json' | 'not-document-file' | 'not-backup-file' | 'bad-document';

export class ExchangeError extends Error {
  constructor(
    readonly code: ExchangeErrorCode,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ExchangeError';
  }
}

/** One document as a file: versioned JSON with the symbol snapshots inside (SPEC §6, «Обмен»). */
export function docFile(id: string, doc: Doc): DocFile {
  return { format: DOC_FILE_FORMAT, version: 1, id, document: doc };
}

function json(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ExchangeError('not-json');
  }
}

function checked(body: unknown, what: string): Doc {
  try {
    return validDocument(body);
  } catch (e) {
    throw new ExchangeError(
      'bad-document',
      `${what}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** Text of a document file → id and validated (migrated) document. Throws ExchangeError. */
export function parseDocFile(text: string): { id: string; doc: Doc } {
  const file = docFileSchema.safeParse(json(text));
  if (!file.success) throw new ExchangeError('not-document-file');
  return { id: file.data.id, doc: checked(file.data.document, file.data.id) };
}

/** Text of a backup file → backup with every document checked before anything is sent. */
export function parseBackupFile(text: string): Backup {
  const backup = backupSchema.safeParse(json(text));
  if (!backup.success) throw new ExchangeError('not-backup-file');
  for (const d of backup.data.documents) checked(d.body, d.id);
  return backup.data;
}

/** Characters that are not allowed in file names on Windows or macOS become spaces. */
export function safeFileName(name: string): string {
  const clean = [...name]
    .map((c) => (c < ' ' || '\\/:*?"<>|'.includes(c) ? ' ' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return clean === '' ? 'ecde' : clean;
}
