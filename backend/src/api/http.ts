import { ServiceError, type ServiceErrorCode } from '../types/domain';

export interface ApiRequest {
  method: string;
  /** Path parameters extracted by API Gateway (or by `matchRoute` in tests). */
  params: Record<string, string>;
  headers: Record<string, string | undefined>;
  body: string | null;
  ip: string;
}

export interface ApiResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const STATUS: Record<ServiceErrorCode, number> = {
  NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  VALIDATION: 400,
  CONFLICT: 409,
  BAD_STATE: 409,
  INFEASIBLE: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

export function baseHeaders(allowedOrigin: string): Record<string, string> {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    // Responses can contain private assignments and raw tokens: never cache them.
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    Vary: 'Origin',
  };
}

export const ok = (data: unknown, allowedOrigin: string, status = 200): ApiResponse => ({
  statusCode: status,
  headers: baseHeaders(allowedOrigin),
  body: JSON.stringify(data),
});

/** Maps errors to a stable, non-leaky shape. Unknown errors never expose messages or stacks. */
export function errorResponse(e: unknown, allowedOrigin: string, route: string, log: (m: string) => void = console.error): ApiResponse {
  if (e instanceof ServiceError && e.code !== 'INTERNAL') {
    const retryAfter: Record<string, string> = e.code === 'RATE_LIMITED' ? { 'Retry-After': '60' } : {};
    return {
      statusCode: STATUS[e.code],
      headers: { ...baseHeaders(allowedOrigin), ...retryAfter },
      body: JSON.stringify({ error: { code: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) } }),
    };
  }
  // Log only the route and error class: never bodies, tokens, keys or assignments.
  log(`internal error route=${route} type=${e instanceof Error ? e.name : typeof e}`);
  return {
    statusCode: 500,
    headers: baseHeaders(allowedOrigin),
    body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } }),
  };
}

export function bearer(headers: Record<string, string | undefined>): string | null {
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'authorization' && v) {
      const m = /^Bearer\s+(\S{8,200})$/i.exec(v.trim());
      return m ? (m[1] as string) : null;
    }
  }
  return null;
}

export const MAX_BODY_BYTES = 64 * 1024;

export function parseBody(raw: string | null): Record<string, unknown> {
  if (raw === null || raw === '') return {};
  if (raw.length > MAX_BODY_BYTES) throw new ServiceError('VALIDATION', 'Request body is too large.');
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new ServiceError('VALIDATION', 'Request body must be valid JSON.');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ServiceError('VALIDATION', 'Request body must be a JSON object.');
  return v as Record<string, unknown>;
}
