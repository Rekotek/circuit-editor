import { CommandError } from '../../commands/commands.ts';
import { ApiError, OfflineError } from '../../storage/api.ts';
import { ExchangeError } from '../../storage/exchange.ts';
import { ui } from '../strings.ts';

const e = ui.library.errors;

const EXCHANGE: Record<ExchangeError['code'], string> = {
  'not-json': e.notJson,
  'not-document-file': e.notDocumentFile,
  'not-backup-file': e.notBackupFile,
  'bad-document': e.badDocument,
};

const API: Record<string, string> = {
  unauthorized: e.unauthorized,
  conflict: e.changedElsewhere,
  'not-found': e.gone,
  'unknown-theme': e.gone,
  'name-empty': e.nameEmpty,
  'name-taken': e.nameTaken,
  'too-large': e.tooLarge,
  'too-many-documents': e.tooManyDocuments,
  'too-many-themes': e.tooManyThemes,
  'title-too-long': e.titleTooLong,
  'bad-document': e.badDocument,
  'read-only': e.readOnly,
};

/** The server's code of a refusal, when the error is one. */
export const refusalCode = (error: unknown): string | undefined =>
  error instanceof ApiError ? error.code : undefined;

/** What went wrong, in the author's words. */
export function errorMessage(error: unknown): string {
  if (error instanceof OfflineError) return e.offline;
  if (error instanceof ApiError) return API[error.code] ?? `${e.unknown} (${error.status})`;
  if (error instanceof ExchangeError) return EXCHANGE[error.code];
  if (error instanceof CommandError && error.code === 'title-empty') return e.titleEmpty;
  return `${e.unknown}: ${error instanceof Error ? error.message : String(error)}`;
}
