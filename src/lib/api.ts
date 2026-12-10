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
  let jsonParseFailed = false;
  if (text) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object') {
        data = parsed as Record<string, unknown>;
      } else {
        jsonParseFailed = true;
      }
    } catch {
      jsonParseFailed = true;
      data = { error: text };
    }
  }

  if (!res.ok) {
    const rawErr = typeof data.error === 'string' ? data.error : '';
    const cleanErr =
      rawErr && !rawErr.trim().startsWith('<!') && !rawErr.trim().startsWith('<html')
        ? rawErr
        : `Request failed (${res.status})`;
    throw new ApiError(cleanErr, res.status, {
      failureStage: typeof data.failureStage === 'string' ? data.failureStage : undefined,
      requestId: typeof data.requestId === 'string' ? data.requestId : undefined,
      rateLimited: typeof data.rateLimited === 'boolean' ? data.rateLimited : undefined,
    });
  }

  if (jsonParseFailed) {
    throw new ApiError('Unable to load server response. Please try again.', 502);
  }

  return data as T;
}
