import { describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import { lambdaFor } from '../src/api/lambda';
import { MemoryRateLimiter } from '../src/api/rateLimit';
import { dispatch, type ApiDeps } from '../src/api/routes';
import { DynamoRepository } from '../src/database/dynamoRepository';
import { SantaCore } from '../src/services/core';
import { LocalSantaService, MemoryStore } from '../src/services/localService';
import { FakeDynamo } from '../src/dev/fakeDynamo';

const ORIGIN = 'https://app.example.test';

const makers: [string, () => SantaCore][] = [
  ['local repository', () => new LocalSantaService(new MemoryStore())],
  ['dynamodb repository (emulator)', () => new SantaCore(new DynamoRepository(new FakeDynamo(), 't'))],
];

function client(deps: ApiDeps) {
  return async (method: string, path: string, o: { key?: string; body?: unknown; raw?: string; ip?: string } = {}) => {
    const res = await dispatch(deps, {
      method,
      path,
      headers: o.key ? { Authorization: `Bearer ${o.key}` } : {},
      body: o.raw ?? (o.body === undefined ? null : JSON.stringify(o.body)),
      ip: o.ip ?? '1.1.1.1',
    });
    return { status: res.statusCode, headers: res.headers, text: res.body, json: JSON.parse(res.body) as any };
  };
}

describe.each(makers)('HTTP API over %s', (_n, make) => {
  const setup = () => {
    const deps: ApiDeps = { core: make(), limiter: new MemoryRateLimiter(), allowedOrigin: ORIGIN, log: () => {} };
    return { deps, call: client(deps) };
  };

  async function lockedRoom(call: ReturnType<typeof client>, n = 5) {
    const created = await call('POST', '/rooms', { body: { title: 'API room', exchangeDate: '2026-12-24', budgetCap: 20 } });
    const { roomId, organiserKey: key } = created.json;
    for (let i = 0; i < n; i++) await call('POST', `/rooms/${roomId}/participants`, { key, body: { name: `P${i}` } });
    const snap = (await call('GET', `/rooms/${roomId}`, { key })).json;
    const drawn = await call('POST', `/rooms/${roomId}/draw`, { key, body: { expectedVersion: snap.room.version } });
    const locked = await call('POST', `/rooms/${roomId}/lock`, { key, body: { expectedVersion: drawn.json.room.version } });
    return { roomId, key, snap: locked.json.snapshot, links: locked.json.links as { participantId: string; token: string }[], created };
  }

  it('runs the full organiser + participant flow', async () => {
    const { call } = setup();
    const { roomId, key, snap, links, created } = await lockedRoom(call);
    expect(created.status).toBe(201);
    expect(snap.room.status).toBe('LOCKED');
    expect(links).toHaveLength(5);

    const rev = await call('GET', `/reveal/${links[0]!.token}`);
    expect(rev.status).toBe(200);
    expect(rev.json.recipient.name).toBeTruthy();

    const wl = await call('PUT', `/reveal/${links[0]!.token}/wishlist`, { body: { categories: ['Books'], note: 'hi' } });
    expect(wl.status).toBe(200);
    expect(wl.json.me.wishlist.categories).toEqual(['Books']);

    const gone = links[1]!.participantId;
    const drop = await call('POST', `/rooms/${roomId}/dropout`, { key, body: { participantIds: [gone], expectedVersion: snap.room.version } });
    expect(drop.status).toBe(200);
    expect(drop.json.persisted).toBe(true);
    expect((await call('GET', `/reveal/${links[1]!.token}`)).status).toBe(404);
    expect((await call('GET', `/reveal/${links[2]!.token}`)).status).toBe(200);
  });

  it('requires a valid organiser key for every organiser route', async () => {
    const { call } = setup();
    const a = await call('POST', '/rooms', { body: { title: 'A', exchangeDate: '2026-12-24', budgetCap: 5 } });
    const b = await call('POST', '/rooms', { body: { title: 'B', exchangeDate: '2026-12-24', budgetCap: 5 } });
    const id = a.json.roomId;
    expect((await call('GET', `/rooms/${id}`)).status).toBe(401);
    expect((await call('GET', `/rooms/${id}`, { key: 'wrong-key-wrong-key' })).status).toBe(401);
    expect((await call('GET', `/rooms/${id}`, { key: b.json.organiserKey })).status).toBe(401); // another room's key
    expect((await call('GET', `/rooms/${id}`, { key: a.json.organiserKey })).status).toBe(200);
    for (const [m, p] of [['POST', 'draw'], ['POST', 'lock'], ['GET', 'validate'], ['POST', 'participants'], ['POST', 'dropout'], ['POST', 'exclusions']] as const) {
      expect((await call(m, `/rooms/${id}/${p}`, { body: {} })).status).toBe(401);
    }
  });

  it('rejects malformed input with 400 and never 500', async () => {
    const { call } = setup();
    const { json: { roomId, organiserKey: key } } = await call('POST', '/rooms', { body: { title: 'V', exchangeDate: '2026-12-24', budgetCap: 5 } });
    expect((await call('POST', '/rooms', { raw: '{nope' })).status).toBe(400);
    expect((await call('POST', '/rooms', { raw: '[1,2]' })).status).toBe(400);
    expect((await call('POST', '/rooms', { raw: JSON.stringify({ title: 'x'.repeat(70_000) }) })).status).toBe(400);
    expect((await call('POST', '/rooms', { body: { title: '', exchangeDate: 'x', budgetCap: 'lots' } })).status).toBe(400);
    expect((await call('POST', `/rooms/${roomId}/draw`, { key, body: {} })).status).toBe(400);
    expect((await call('POST', `/rooms/${roomId}/draw`, { key, body: { expectedVersion: '1' } })).status).toBe(400);
    expect((await call('POST', `/rooms/${roomId}/participants`, { key, body: { name: 42 } })).status).toBe(400);
    expect((await call('POST', `/rooms/${roomId}/participants`, { key, body: { name: 'A', wishlist: { categories: ['Weapons'] } } })).status).toBe(400);
    expect((await call('POST', `/rooms/${roomId}/dropout`, { key, body: { participantIds: 'x', expectedVersion: 1 } })).status).toBe(400);
    expect((await call('POST', `/rooms/${roomId}/exclusions`, { key, body: { a: 'nope', b: 'nada' } })).status).toBe(400);
  });

  it('returns 422 with an explanation for impossible draws and leaves the room unchanged', async () => {
    const { call } = setup();
    const { json: { roomId, organiserKey: key } } = await call('POST', '/rooms', { body: { title: 'I', exchangeDate: '2026-12-24', budgetCap: 5 } });
    await call('POST', `/rooms/${roomId}/participants`, { key, body: { name: 'A' } });
    const s = (await call('POST', `/rooms/${roomId}/participants`, { key, body: { name: 'B' } })).json;
    const [a, b] = s.participants.map((p: any) => p.id);
    const ex = await call('POST', `/rooms/${roomId}/exclusions`, { key, body: { a, b, bidirectional: true } });
    expect(ex.status).toBe(201);
    const res = await call('POST', `/rooms/${roomId}/draw`, { key, body: { expectedVersion: ex.json.room.version } });
    expect(res.status).toBe(422);
    expect(res.json.error.code).toBe('INFEASIBLE');
    expect(res.json.error.details.issues.length).toBeGreaterThan(0);
    const after = (await call('GET', `/rooms/${roomId}`, { key })).json;
    expect(after.room.status).toBe('DRAFT');
    expect(after.assignment).toBeNull();
  });

  it('returns 409 for a stale expectedVersion', async () => {
    const { call } = setup();
    const { roomId, key, snap } = await lockedRoom(call);
    const res = await call('POST', `/rooms/${roomId}/dropout`, { key, body: { participantIds: [snap.participants[0].id], expectedVersion: 1 } });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('CONFLICT');
  });

  it('404s unknown routes, wrong methods and malformed path parameters', async () => {
    const { call } = setup();
    expect((await call('GET', '/nothing')).status).toBe(404);
    expect((await call('DELETE', '/rooms')).status).toBe(404);
    expect((await call('GET', '/reveal/' + 'a'.repeat(200))).status).toBe(404);
    expect((await call('GET', '/reveal/has.dots.here!!')).status).toBe(404);
  });

  it('rate-limits public endpoints per IP with Retry-After', async () => {
    const { call } = setup();
    const tok = 'z'.repeat(43);
    for (let i = 0; i < 30; i++) expect((await call('GET', `/reveal/${tok}`, { ip: '9.9.9.9' })).status).toBe(404);
    const blocked = await call('GET', `/reveal/${tok}`, { ip: '9.9.9.9' });
    expect(blocked.status).toBe(429);
    expect(blocked.headers['Retry-After']).toBe('60');
    expect((await call('GET', `/reveal/${tok}`, { ip: '8.8.8.8' })).status).toBe(404); // other client unaffected
    for (let i = 0; i < 10; i++) expect((await call('POST', '/rooms', { ip: '7.7.7.7', body: { title: 'R', exchangeDate: '2026-12-24', budgetCap: 5 } })).status).toBe(201);
    expect((await call('POST', '/rooms', { ip: '7.7.7.7', body: { title: 'R', exchangeDate: '2026-12-24', budgetCap: 5 } })).status).toBe(429);
  });

  it('sets no-store, CORS and hardening headers', async () => {
    const { call } = setup();
    const r = await call('POST', '/rooms', { body: { title: 'H', exchangeDate: '2026-12-24', budgetCap: 5 } });
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(r.headers['Access-Control-Allow-Origin']).toBe(ORIGIN);
    expect(r.headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('reveal responses expose nothing about other participants', async () => {
    const { call } = setup();
    const { snap, links } = await lockedRoom(call, 6);
    const byId = new Map<string, any>(snap.participants.map((p: any) => [p.id, p]));
    for (const l of links) {
      const res = await call('GET', `/reveal/${l.token}`);
      const mine = byId.get(l.participantId);
      const target = byId.get(snap.assignment[l.participantId]);
      for (const p of snap.participants) {
        if (p.id !== mine.id && p.id !== target.id) expect(res.text).not.toContain(p.name);
        expect(res.text).not.toContain(p.id);
      }
      expect(res.text).not.toContain('assignment');
    }
  });
});

describe('error masking and logging', () => {
  it('hides internal error details and never logs request secrets', async () => {
    const log = vi.fn();
    const core = new SantaCore(new DynamoRepository(new FakeDynamo(), 't'));
    vi.spyOn(core, 'getReveal').mockRejectedValue(new Error('ConditionalCheckFailed: table secret-table-name'));
    const deps: ApiDeps = { core, limiter: new MemoryRateLimiter(), allowedOrigin: ORIGIN, log };
    const token = 'SECRETTOKEN'.repeat(4);
    const res = await dispatch(deps, { method: 'GET', path: `/reveal/${token}`, headers: {}, body: null, ip: '1.2.3.4' });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret-table-name');
    expect(res.body).not.toContain('ConditionalCheckFailed');
    const logged = log.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('route=getReveal');
    expect(logged).not.toContain(token);
    expect(logged).not.toContain('secret-table-name');
  });
});

describe('Lambda adapter', () => {
  it('maps an API Gateway proxy event (incl. base64 body) to a route and back', async () => {
    const deps: ApiDeps = { core: new SantaCore(new DynamoRepository(new FakeDynamo(), 't')), limiter: new MemoryRateLimiter(), allowedOrigin: ORIGIN, log: () => {} };
    const body = Buffer.from(JSON.stringify({ title: 'Lambda', exchangeDate: '2026-12-24', budgetCap: 9 })).toString('base64');
    const event = { httpMethod: 'POST', body, isBase64Encoded: true, headers: {}, pathParameters: null, requestContext: { identity: { sourceIp: '5.5.5.5' } } } as unknown as APIGatewayProxyEvent;
    const res = await lambdaFor('createRoom', () => deps)(event);
    expect(res.statusCode).toBe(201);
    const { roomId, organiserKey } = JSON.parse(res.body);
    const get = await lambdaFor('getRoom', () => deps)({
      httpMethod: 'GET', body: null, headers: { authorization: `Bearer ${organiserKey}` }, pathParameters: { id: roomId }, requestContext: { identity: { sourceIp: '5.5.5.5' } },
    } as unknown as APIGatewayProxyEvent);
    expect(get.statusCode).toBe(200);
    expect(JSON.parse(get.body).room.title).toBe('Lambda');
  });
});
