import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryRateLimiter } from '../src/api/rateLimit';
import { createDevDeps, createServer } from '../src/dev/server';
import { HttpSantaService } from '../src/services/httpService';
import { ServiceError } from '../src/types/domain';

const ORIGIN = 'http://localhost:3000';
let server: ReturnType<typeof createServer>;
let base: string;

beforeAll(async () => {
  server = createServer(createDevDeps(ORIGIN, new MemoryRateLimiter()));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('dev API server over real HTTP', () => {
  it('answers CORS preflight for the configured origin only', async () => {
    const res = await fetch(`${base}/rooms`, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' } });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-headers')).toContain('Authorization');
  });

  it('runs create -> participants -> draw -> lock -> reveal over real HTTP', async () => {
    const svc = new HttpSantaService(base);
    const { roomId, organiserKey } = await svc.createRoom({ title: 'Net test', exchangeDate: '2026-12-24', budgetCap: 25 });
    let snap = await svc.getRoom(roomId, organiserKey);
    for (let i = 0; i < 4; i++) snap = await svc.addParticipant(roomId, organiserKey, { name: `Person ${i}` });
    snap = await svc.draw(roomId, organiserKey, { expectedVersion: snap.room.version });
    const { links } = await svc.lock(roomId, organiserKey, { expectedVersion: snap.room.version });
    expect(links).toHaveLength(4);
    // A fresh client (no shared state with the organiser) can open a reveal link.
    const view = await new HttpSantaService(base).getReveal(links[0]!.token);
    expect(view.recipient.name).not.toBe(view.me.name);
    await expect(svc.getRoom(roomId, 'wrong-key-wrong-key-wrong-key')).rejects.toBeInstanceOf(ServiceError);
  });

  it('returns a generic 404 for unknown routes', async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
  });
});
