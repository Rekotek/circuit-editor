import { handle, type Env } from './app.ts';

/** Cloudflare Worker: serves /api/*; everything else is static assets (SPA). */
export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
} satisfies ExportedHandler<Env>;
