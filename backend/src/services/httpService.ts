import type { ExclusionInput } from '../types';
import {
  ServiceError,
  type DropoutOutcome,
  type ParticipantInput,
  type RevealLink,
  type RevealView,
  type RoomInput,
  type RoomSnapshot,
  type SantaService,
  type ServiceErrorCode,
  type ValidateOutcome,
  type Wishlist,
} from '../types/domain';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

const CODES: ServiceErrorCode[] = ['NOT_FOUND', 'UNAUTHORIZED', 'VALIDATION', 'CONFLICT', 'BAD_STATE', 'INFEASIBLE', 'RATE_LIMITED', 'INTERNAL'];

/**
 * SantaService over the HTTP API (API Gateway in AWS, or the local dev server).
 * Same contract as the in-browser demo service, so the UI does not know which one it has.
 * `mode` is 'aws' because it talks to the real API contract; the UI decides how to label
 * an emulated dev server (see frontend/lib/service.ts).
 */
export class HttpSantaService implements SantaService {
  readonly mode = 'aws' as const;
  private readonly base: string;

  constructor(
    baseUrl: string,
    private readonly fetchImpl: FetchLike = (u, i) => fetch(u, i),
  ) {
    this.base = baseUrl.replace(/\/+$/, '');
  }

  private async call<T>(method: string, path: string, opts: { key?: string; body?: unknown } = {}): Promise<T> {
    const headers: Record<string, string> = {};
    if (opts.key) headers['Authorization'] = `Bearer ${opts.key}`;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers,
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      });
    } catch {
      throw new ServiceError('INTERNAL', 'Could not reach the server. Check your connection and try again.');
    }
    const text = await res.text();
    let json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const e = json?.error;
      const code: ServiceErrorCode = CODES.includes(e?.code) ? e.code : res.status === 429 ? 'RATE_LIMITED' : 'INTERNAL';
      throw new ServiceError(code, typeof e?.message === 'string' ? e.message : 'The server returned an unexpected error.', e?.details);
    }
    return json as T;
  }

  private room = (id: string) => `/rooms/${encodeURIComponent(id)}`;

  createRoom(input: RoomInput) {
    return this.call<{ roomId: string; organiserKey: string }>('POST', '/rooms', { body: input });
  }
  getRoom(roomId: string, key: string) {
    return this.call<RoomSnapshot>('GET', this.room(roomId), { key });
  }
  updateRoom(roomId: string, key: string, patch: Partial<RoomInput>) {
    return this.call<RoomSnapshot>('PATCH', this.room(roomId), { key, body: patch });
  }
  addParticipant(roomId: string, key: string, input: ParticipantInput) {
    return this.call<RoomSnapshot>('POST', `${this.room(roomId)}/participants`, { key, body: input });
  }
  updateParticipant(roomId: string, key: string, pid: string, patch: Partial<ParticipantInput>) {
    return this.call<RoomSnapshot>('PATCH', `${this.room(roomId)}/participants/${encodeURIComponent(pid)}`, { key, body: patch });
  }
  removeParticipant(roomId: string, key: string, pid: string) {
    return this.call<RoomSnapshot>('DELETE', `${this.room(roomId)}/participants/${encodeURIComponent(pid)}`, { key });
  }
  addExclusion(roomId: string, key: string, rule: ExclusionInput) {
    return this.call<RoomSnapshot>('POST', `${this.room(roomId)}/exclusions`, { key, body: rule });
  }
  removeExclusion(roomId: string, key: string, ruleId: string) {
    return this.call<RoomSnapshot>('DELETE', `${this.room(roomId)}/exclusions/${encodeURIComponent(ruleId)}`, { key });
  }
  validate(roomId: string, key: string) {
    return this.call<ValidateOutcome>('GET', `${this.room(roomId)}/validate`, { key });
  }
  draw(roomId: string, key: string, opts: { expectedVersion: number; seed?: string }) {
    return this.call<RoomSnapshot>('POST', `${this.room(roomId)}/draw`, { key, body: opts });
  }
  lock(roomId: string, key: string, opts: { expectedVersion: number }) {
    return this.call<{ snapshot: RoomSnapshot; links: RevealLink[] }>('POST', `${this.room(roomId)}/lock`, { key, body: opts });
  }
  reissueToken(roomId: string, key: string, pid: string) {
    return this.call<RevealLink>('POST', `${this.room(roomId)}/participants/${encodeURIComponent(pid)}/reveal-token`, { key, body: {} });
  }
  dropout(roomId: string, key: string, opts: { participantIds: string[]; expectedVersion: number; allowFullRedraw?: boolean }) {
    return this.call<DropoutOutcome>('POST', `${this.room(roomId)}/dropout`, { key, body: opts });
  }
  complete(roomId: string, key: string) {
    return this.call<RoomSnapshot>('POST', `${this.room(roomId)}/complete`, { key, body: {} });
  }
  getReveal(token: string) {
    return this.call<RevealView>('GET', `/reveal/${encodeURIComponent(token)}`);
  }
  updateOwnWishlist(token: string, wishlist: Partial<Wishlist>) {
    return this.call<RevealView>('PUT', `/reveal/${encodeURIComponent(token)}/wishlist`, { body: wishlist });
  }
}
