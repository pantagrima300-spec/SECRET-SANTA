import type { SantaService } from '../types/domain';
import { ServiceError } from '../types/domain';
import { bearer, errorResponse, ok, parseBody, type ApiRequest, type ApiResponse } from './http';
import type { RateLimiter } from './rateLimit';

export interface ApiDeps {
  core: SantaService;
  limiter: RateLimiter;
  allowedOrigin: string;
  log?: (m: string) => void;
}

interface Ctx {
  core: SantaService;
  params: Record<string, string>;
  key: string;
  body: Record<string, unknown>;
}

interface Route {
  name: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** API Gateway resource path. */
  path: string;
  auth: 'organiser' | 'public';
  /** Per-IP fixed-window limit for public endpoints. */
  limit?: { scope: string; max: number; windowSec: number };
  status?: number;
  run(c: Ctx): Promise<unknown>;
}

const int = (v: unknown, label: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new ServiceError('VALIDATION', `${label} must be a positive integer.`);
  return v;
};
const strOpt = (v: unknown, label: string): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > 64) throw new ServiceError('VALIDATION', `${label} must be a short string.`);
  return v;
};
const obj = (v: unknown, label: string): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ServiceError('VALIDATION', `${label} must be an object.`);
  return v as Record<string, unknown>;
};

// The input shapes below are validated in depth by the service layer (validation/input.ts);
// here we only guarantee the right top-level types before handing data over.
export const routes: Route[] = [
  { name: 'createRoom', method: 'POST', path: '/rooms', auth: 'public', status: 201, limit: { scope: 'create', max: 10, windowSec: 3600 }, run: ({ core, body }) => core.createRoom(body as never) },
  { name: 'getRoom', method: 'GET', path: '/rooms/{id}', auth: 'organiser', run: ({ core, params, key }) => core.getRoom(params.id!, key) },
  { name: 'updateRoom', method: 'PATCH', path: '/rooms/{id}', auth: 'organiser', run: ({ core, params, key, body }) => core.updateRoom(params.id!, key, body as never) },
  { name: 'addParticipant', method: 'POST', path: '/rooms/{id}/participants', auth: 'organiser', run: ({ core, params, key, body }) => core.addParticipant(params.id!, key, body as never) },
  { name: 'updateParticipant', method: 'PATCH', path: '/rooms/{id}/participants/{uid}', auth: 'organiser', run: ({ core, params, key, body }) => core.updateParticipant(params.id!, key, params.uid!, body as never) },
  { name: 'removeParticipant', method: 'DELETE', path: '/rooms/{id}/participants/{uid}', auth: 'organiser', run: ({ core, params, key }) => core.removeParticipant(params.id!, key, params.uid!) },
  { name: 'revealToken', method: 'POST', path: '/rooms/{id}/participants/{uid}/reveal-token', auth: 'organiser', run: ({ core, params, key }) => core.reissueToken(params.id!, key, params.uid!) },
  { name: 'addExclusion', method: 'POST', path: '/rooms/{id}/exclusions', auth: 'organiser', status: 201, run: ({ core, params, key, body }) => core.addExclusion(params.id!, key, { a: body.a as string, b: body.b as string, bidirectional: body.bidirectional === true }) },
  { name: 'removeExclusion', method: 'DELETE', path: '/rooms/{id}/exclusions/{rid}', auth: 'organiser', run: ({ core, params, key }) => core.removeExclusion(params.id!, key, params.rid!) },
  { name: 'validate', method: 'GET', path: '/rooms/{id}/validate', auth: 'organiser', run: ({ core, params, key }) => core.validate(params.id!, key) },
  { name: 'draw', method: 'POST', path: '/rooms/{id}/draw', auth: 'organiser', run: ({ core, params, key, body }) => core.draw(params.id!, key, { expectedVersion: int(body.expectedVersion, 'expectedVersion'), ...(strOpt(body.seed, 'seed') ? { seed: body.seed as string } : {}) }) },
  { name: 'lock', method: 'POST', path: '/rooms/{id}/lock', auth: 'organiser', run: ({ core, params, key, body }) => core.lock(params.id!, key, { expectedVersion: int(body.expectedVersion, 'expectedVersion') }) },
  {
    name: 'dropout',
    method: 'POST',
    path: '/rooms/{id}/dropout',
    auth: 'organiser',
    run: ({ core, params, key, body }) => {
      const ids = body.participantIds;
      if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string' || x.length > 64)) throw new ServiceError('VALIDATION', 'participantIds must be a list of ids.');
      return core.dropout(params.id!, key, { participantIds: ids as string[], expectedVersion: int(body.expectedVersion, 'expectedVersion'), allowFullRedraw: body.allowFullRedraw === true });
    },
  },
  { name: 'complete', method: 'POST', path: '/rooms/{id}/complete', auth: 'organiser', run: ({ core, params, key }) => core.complete(params.id!, key) },
  { name: 'getReveal', method: 'GET', path: '/reveal/{token}', auth: 'public', limit: { scope: 'reveal', max: 30, windowSec: 60 }, run: ({ core, params }) => core.getReveal(params.token!) },
  { name: 'updateWishlist', method: 'PUT', path: '/reveal/{token}/wishlist', auth: 'public', limit: { scope: 'reveal', max: 30, windowSec: 60 }, run: ({ core, params, body }) => core.updateOwnWishlist(params.token!, obj(body, 'body') as never) },
];

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN = /^[A-Za-z0-9_-]{1,128}$/;

export const routeByName = (name: string): Route => {
  const r = routes.find((x) => x.name === name);
  if (!r) throw new Error(`unknown route ${name}`);
  return r;
};

/** Match a concrete request path to a route (used by local harnesses/tests; API Gateway does this in production). */
export function matchRoute(method: string, path: string): { route: Route; params: Record<string, string> } | null {
  for (const route of routes) {
    if (route.method !== method.toUpperCase()) continue;
    const names: string[] = [];
    const re = new RegExp(`^${route.path.replace(/\{(\w+)\}/g, (_m, n: string) => (names.push(n), '([^/]+)'))}$`);
    const m = re.exec(path.replace(/\/+$/, '') || '/');
    if (m) return { route, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1] as string)])) };
  }
  return null;
}

/** Full request pipeline for one route: limit -> authenticate -> parse -> run -> map errors. */
export async function handleRoute(deps: ApiDeps, route: Route, req: ApiRequest): Promise<ApiResponse> {
  const { core, limiter, allowedOrigin } = deps;
  try {
    for (const [k, v] of Object.entries(req.params)) {
      if (!(k === 'token' ? TOKEN : ID).test(v)) throw new ServiceError('NOT_FOUND', 'Not found.');
    }
    if (route.limit) {
      const allowed = await limiter.hit(route.limit.scope, req.ip, route.limit.max, route.limit.windowSec);
      if (!allowed) throw new ServiceError('RATE_LIMITED', 'Too many requests. Please wait a minute and try again.');
    }
    let key = '';
    if (route.auth === 'organiser') {
      const k = bearer(req.headers);
      if (!k) throw new ServiceError('UNAUTHORIZED', 'Organiser key required.');
      key = k;
    }
    const body = route.method === 'GET' || route.method === 'DELETE' ? {} : parseBody(req.body);
    const result = await route.run({ core, params: req.params, key, body });
    return ok(result, allowedOrigin, route.status ?? 200);
  } catch (e) {
    return errorResponse(e, allowedOrigin, route.name, deps.log);
  }
}

/** Resolve by method + path, then handle. 404 for unknown routes. */
export async function dispatch(deps: ApiDeps, req: Omit<ApiRequest, 'params'> & { path: string }): Promise<ApiResponse> {
  const hit = matchRoute(req.method, req.path);
  if (!hit) return errorResponse(new ServiceError('NOT_FOUND', 'Not found.'), deps.allowedOrigin, 'none', deps.log);
  return handleRoute(deps, hit.route, { ...req, params: hit.params });
}
