import type { ApiError } from '../../server/src/schema.ts'

/** An error that the server named, or `no_reply` if there was no answer that we can read. */
export class Failure extends Error {
  code: string
  details?: unknown

  constructor(code: string, message = '', details?: unknown) {
    super(message)
    this.code = code
    this.details = details
  }
}

export async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let response: Response
  let json: unknown
  try {
    response = await fetch(`/api/v1${path}`, {
      method, cache: 'no-store',
      signal: method === 'GET' ? AbortSignal.timeout(20_000) : undefined, // Reading is quick. An answer or a long text is not.
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    })
    json = response.status === 204 ? undefined : await response.json()
  } catch {
    throw new Failure('no_reply')
  }
  if (response.ok) return json as T
  const error = (json as Partial<ApiError> | null)?.error
  throw error ? new Failure(error.code, error.message, error.details) : new Failure('no_reply')
}

export const asFailure = (error: unknown) => (error instanceof Failure ? error : new Failure('internal', String(error)))
