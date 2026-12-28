import { z } from 'zod';
import { parseDocument, type Doc } from '../model/document.ts';
import { checkInvariants } from '../model/invariants.ts';

/**
 * The API contract, shared by the Worker and the client (docs/plans/stage-3.md).
 * Ids are made by the client, timestamps (ISO-8601 UTC) by the server.
 */

export const MAX_ID_LENGTH = 64;
/**
 * Limits against accidents (ADR-047). Lengths are counted as `String.length`, like the
 * `maxLength` of an input. The numbers of documents and themes limit students only.
 */
export const MAX_TITLE_LENGTH = 200;
export const MAX_THEME_NAME_LENGTH = 200;
export const MAX_STUDENT_DOCUMENTS = 500;
export const MAX_STUDENT_THEMES = 100;

/**
 * `title` + `suffix` within the title limit: the title gives way, the suffix (« (копия)») stays.
 * A copy of a schematic with a title at the limit must not be refused for its own name.
 */
export const titleWithSuffix = (title: string, suffix: string): string =>
  title.slice(0, Math.max(0, MAX_TITLE_LENGTH - suffix.length)).trimEnd() + suffix;
const id = z.string().min(1).max(MAX_ID_LENGTH);
/** Server time, as `Date.prototype.toISOString` writes it. */
const timestamp = z.iso.datetime();

export const visibilitySchema = z.enum(['private', 'shared']);
export type Visibility = z.infer<typeof visibilitySchema>;

export const themeSchema = z.object({ id, name: z.string(), sort: z.int() });
export type Theme = z.infer<typeof themeSchema>;

export const docMetaSchema = z.object({
  id,
  title: z.string(),
  subtitle: z.string(),
  themeId: id.nullable(),
  sheetFormat: z.enum(['A4', 'A5']),
  orientation: z.enum(['portrait', 'landscape']),
  lang: z.enum(['ru', 'lv']),
  createdAt: z.string(),
  updatedAt: z.string(),
  revision: z.int().positive(),
  /** Cache entries written before accounts have no visibility: they were private. */
  visibility: visibilitySchema.default('private'),
});
export type DocMeta = z.infer<typeof docMetaSchema>;

/** A document of another user that this user may read (`GET /api/shared`). */
export const sharedDocSchema = docMetaSchema.extend({ ownerId: id, ownerName: z.string() });
export type SharedDoc = z.infer<typeof sharedDocSchema>;

/** The signed-in user (`GET /api/me`). */
export const userSchema = z.object({
  id,
  login: z.string(),
  displayName: z.string(),
  role: z.enum(['admin', 'student']),
});
export type User = z.infer<typeof userSchema>;

/**
 * The answer of `POST /api/login` and `GET /api/me`. `shortSession` (ADR-047): the login was
 * on somebody else's computer, so the client must not keep the user for work without a
 * connection. The server knows it; the client does not store it. A server from before ADR-047
 * does not send it and has no short sessions.
 */
export const signedInSchema = z.object({
  user: userSchema,
  shortSession: z.boolean().default(false),
});
export type SignedIn = z.infer<typeof signedInSchema>;

/** An account as the admin sees it (`GET /api/users`). */
export const accountSchema = userSchema.extend({
  createdAt: z.string(),
  disabled: z.boolean(),
  hasPassword: z.boolean(),
});
export type Account = z.infer<typeof accountSchema>;

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 200;
/**
 * A new password (ADR-043): 8 to 200 characters with a lower case letter, an upper case letter
 * (any alphabet) and a digit. Passwords set before the rule still sign in: login does not check it.
 */
export function isStrongPassword(p: string): boolean {
  return (
    p.length >= MIN_PASSWORD_LENGTH &&
    p.length <= MAX_PASSWORD_LENGTH &&
    /\p{Ll}/u.test(p) &&
    /\p{Lu}/u.test(p) &&
    /[0-9]/.test(p)
  );
}
const password = z.string().refine(isStrongPassword);
/** Logins: latin letters, digits, dot, dash, underscore; compared without case. */
export const loginSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._-]{2,32}$/);
const displayName = z.string().trim().min(1).max(60);

export const loginRequest = z.object({
  login: z.string().max(64),
  password: z.string().max(MAX_PASSWORD_LENGTH),
  /** Somebody else's computer (ADR-047): the session ends with the browser, or in 12 hours. */
  shortSession: z.boolean().optional(),
});
export const passwordRequest = z.object({
  current: z.string().max(MAX_PASSWORD_LENGTH),
  next: password,
});
export const userCreateRequest = z.object({ login: loginSchema, displayName, password });
export const userUpdateRequest = z.object({
  displayName: displayName.optional(),
  password: password.optional(),
  disabled: z.boolean().optional(),
});

/** Requests. Document bodies are checked separately with validDocument. */
export const saveRequest = z.object({ body: z.unknown(), themeId: id.nullable().optional() });
export const moveRequest = z.object({ themeId: id.nullable() });
export const visibilityRequest = z.object({ visibility: visibilitySchema });
export const duplicateRequest = z.object({ id, title: z.string().trim().min(1) });
/** A theme name as a request may carry it; names stored before ADR-047 may be longer. */
const themeName = z.string().max(MAX_THEME_NAME_LENGTH);
export const themeCreateRequest = z.object({ id, name: themeName });
export const themeRenameRequest = z.object({ name: themeName });
/** Theme ids in the wanted order. */
export const themeOrderRequest = z.object({ order: z.array(id).max(1000) });

export const BACKUP_FORMAT = 'ecde-backup';
export const backupSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(1),
  exportedAt: z.string(),
  themes: z.array(themeSchema),
  documents: z.array(
    z.object({
      id,
      themeId: id.nullable(),
      createdAt: timestamp,
      updatedAt: timestamp,
      body: z.unknown(),
    }),
  ),
});
export type Backup = z.infer<typeof backupSchema>;
/**
 * A backup as `POST /api/restore` takes it: theme names within the limit (ADR-047). Reading a
 * backup stays without it, so an account with an older, longer name can still download one.
 */
export const restoreRequest = backupSchema.extend({
  themes: z.array(themeSchema.extend({ name: themeName })),
});

export const DOC_FILE_FORMAT = 'ecde-document';
export const docFileSchema = z.object({
  format: z.literal(DOC_FILE_FORMAT),
  version: z.literal(1),
  id,
  document: z.unknown(),
});
export type DocFile = z.infer<typeof docFileSchema>;

export interface RestoreResult {
  /** Documents written. */
  readonly documents: number;
  /** Themes created (themes found by id or name are reused). */
  readonly themes: number;
  /** Documents that got a new id because theirs was taken. */
  readonly newIds: number;
}

/** A stored document body may not be larger than this (D1 keeps a row under 2 MB). */
export const MAX_BODY_BYTES = 1_500_000;

/**
 * Untrusted JSON → document: older versions are migrated, then the schema and the model
 * invariants are checked (a valid shape with dangling links would crash the editor).
 */
export function validDocument(json: unknown): Doc {
  const doc = parseDocument(json);
  const errors = checkInvariants(doc);
  if (errors.length > 0) throw new Error(`Document breaks invariants: ${errors.join('; ')}`);
  return doc;
}

/** Theme names are compared without case and surrounding spaces. */
export const themeKey = (name: string): string => name.normalize('NFC').trim().toLowerCase();
