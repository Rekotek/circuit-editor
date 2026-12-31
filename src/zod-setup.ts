import { config } from 'zod';

/**
 * The site forbids eval (public/_headers): without this zod tries it and the browser reports a
 * violation. It tries when a schema is made, so main.tsx imports this module before any other.
 */
config({ jitless: true });
