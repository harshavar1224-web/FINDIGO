export class ApiError extends Error {
  status: number;
  failureStage?: string;
  requestId?: string;
  rateLimited?: boolean;

  constructor(
    message: string,
    status: number,
    meta?: { failureStage?: string; requestId?: string; rateLimited?: boolean }
  ) {
    super(message);
    this.status = status;
    this.failureStage = meta?.failureStage;
    this.requestId = meta?.requestId;
    this.rateLimited = meta?.rateLimited;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    throw new ApiError(
      (typeof data.error === 'string' && data.error) || `Request failed (${res.status})`,
      res.status,
      {
        failureStage: typeof data.failureStage === 'string' ? data.failureStage : undefined,
        requestId: typeof data.requestId === 'string' ? data.requestId : undefined,
        rateLimited: typeof data.rateLimited === 'boolean' ? data.rateLimited : undefined,
      }
    );
  }

  return data as T;
}
