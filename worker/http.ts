/** An error that becomes a JSON response: { error: code, ...extra }. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const json = (data: unknown, status = 200): Response => Response.json(data, { status });

export const noContent = (): Response => new Response(null, { status: 204 });

/** Request body as JSON; anything unreadable is a 400. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return (await request.json()) as unknown;
  } catch {
    throw new HttpError(400, 'bad-request', { message: 'Body is not JSON' });
  }
}

interface Parser<T> {
  safeParse(
    v: unknown,
  ): { success: true; data: T } | { success: false; error: { message: string } };
}

export function parse<T>(schema: Parser<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, 'bad-request', { message: r.error.message });
  return r.data;
}
