import type { z } from 'zod';
import type { symbolSchema } from '../../src/model/symbol.ts';

/** A definition as written to the JSON file (before the schema fills in defaults). */
export type SymbolJson = z.input<typeof symbolSchema>;
