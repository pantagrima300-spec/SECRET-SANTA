import { beforeEach, describe, expect, it } from 'vitest';
import { DynamoRepository } from '../src/database/dynamoRepository';
import { dispatch } from '../src/api/routes';
import { SantaCore } from '../src/services/core';
import { HttpSantaService } from '../src/services/httpService';
import { LocalSantaService, MemoryStore, sha256Hex } from '../src/services/localService';
import { ServiceError, type SantaService } from '../src/types/domain';
import { FakeDynamo } from '../src/dev/fakeDynamo';
import { dumpTable, ensureTable, isReachable, localDocClient } from '../src/dev/localDynamo';

// Optional: set DYNAMODB_ENDPOINT (e.g. http://localhost:8000) to also run the suite on DynamoDB Local.
const DDB_ENDPOINT = process.env['DYNAMODB_ENDPOINT'];
const ddbUp = DDB_ENDPOINT ? await isReachable(DDB_ENDPOINT) : false;

interface Backend {
  svc: SantaService;
  /** Raw persisted data as one string, to assert on what is (not) stored. */
  dump: () => string | Promise<string>;
}
const backends: [string, () => Backend | Promise<Backend>][] = [
  [
    'local (localStorage repository)',
    () => {
      const store = new MemoryStore();
      return { svc: new LocalSantaService(store), dump: () => store.getItem('sss:v1:db') ?? '' };
    },
  ],
  [
    'aws (DynamoDB repository on emulator)',
    () => {
      const db = new FakeDynamo();
      return { svc: new SantaCore(new DynamoRepository(db, 'test-table')), dump: () => db.dump() };
    },
  ],
  [
    'http client -> API handlers -> DynamoDB repository (emulator)',
    () => {
      const db = new FakeDynamo();
      const core = new SantaCore(new DynamoRepository(db, 'test-table'));
      // No network: the client's fetch is wired straight into the same request pipeline API Gateway + Lambda use.
      const fetchImpl = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
        const res = await dispatch(
          { core, limiter: { hit: async () => true }, allowedOrigin: 'http://test', log: () => {} },
          { method: init.method, path: new URL(url).pathname, headers: init.headers, body: init.body ?? null, ip: '127.0.0.1' },
        );
        return { ok: res.statusCode < 400, status: res.statusCode, text: async () => res.body };
      };
      return { svc: new HttpSantaService('http://api.test/prod'.replace('/prod', ''), fetchImpl), dump: () => db.dump() };
    },
  ],
  ...(ddbUp
    ? ([
        [
          'DynamoDB Local (real DynamoDB engine, not AWS)',
          async () => {
            const db = localDocClient(DDB_ENDPOINT!);
            const table = `t-${Math.random().toString(36).slice(2)}`;
            await ensureTable(db, table);
            return { svc: new SantaCore(new DynamoRepository(db, table)), dump: () => dumpTable(db, table) };
          },
        ],
      ] as [string, () => Promise<Backend>][])
    : []),
];

let svc: SantaService;
let dump: () => string | Promise<string>;
let roomId: string;
let key: string;
let ids: string[];

async function setup(make: () => Backend | Promise<Backend>, n = 5) {
  ({ svc, dump } = await make());
  ({ roomId, organiserKey: key } = await svc.createRoom({ title: 'Test', exchangeDate: '2026-12-24', budgetCap: 25 }));
  let snap = await svc.getRoom(roomId, key);
  for (let i = 0; i < n; i++) snap = await svc.addParticipant(roomId, key, { name: `Person ${i}` });
  ids = snap.participants.map((p) => p.id);
  return snap;
}
describe.each(backends)('%s', (_name, make) => {
const code = async (p: Promise<unknown>) => (await p.then(() => null, (e: ServiceError) => e.code)) as string | null;

describe('service', () => {
  beforeEach(async () => {
    await setup(make);
  });

  it('rejects wrong organiser key and unknown rooms identically', async () => {
    expect(await code(svc.getRoom(roomId, 'nope'))).toBe('UNAUTHORIZED');
    expect(await code(svc.getRoom('missing', key))).toBe('UNAUTHORIZED');
  });

  it('validates input', async () => {
    expect(await code(svc.addParticipant(roomId, key, { name: '   ' }))).toBe('VALIDATION');
    expect(await code(svc.addParticipant(roomId, key, { name: 'Person 0' }))).toBe('VALIDATION');
    expect(await code(svc.createRoom({ title: 'x', exchangeDate: 'bad', budgetCap: 5 }))).toBe('VALIDATION');
    expect(await code(svc.createRoom({ title: 'x', exchangeDate: '2026-12-24', budgetCap: -1 }))).toBe('VALIDATION');
  });

  it('draw -> lock flow with exclusions; failed draw locks nothing', async () => {
    let s = await svc.addExclusion(roomId, key, { a: ids[0]!, b: ids[1]!, bidirectional: true });
    s = await svc.draw(roomId, key, { expectedVersion: s.room.version });
    expect(s.room.status).toBe('READY');
    expect(s.assignment![ids[0]!]).not.toBe(ids[1]);
    const { snapshot, links } = await svc.lock(roomId, key, { expectedVersion: s.room.version });
    expect(snapshot.room.status).toBe('LOCKED');
    expect(links).toHaveLength(5);

    // infeasible room: 2 people who are mutually excluded
    const s2 = (await make()).svc;
    const r = await s2.createRoom({ title: 'T', exchangeDate: '2026-12-24', budgetCap: 10 });
    await s2.addParticipant(r.roomId, r.organiserKey, { name: 'A' });
    let sn = await s2.addParticipant(r.roomId, r.organiserKey, { name: 'B' });
    sn = await s2.addExclusion(r.roomId, r.organiserKey, { a: sn.participants[0]!.id, b: sn.participants[1]!.id, bidirectional: true });
    expect(await code(s2.draw(r.roomId, r.organiserKey, { expectedVersion: sn.room.version }))).toBe('INFEASIBLE');
    const after = await s2.getRoom(r.roomId, r.organiserKey);
    expect(after.room.status).toBe('DRAFT');
    expect(after.assignment).toBeNull();
  });

  it('detects concurrent writes via version conditions', async () => {
    const s = await svc.getRoom(roomId, key);
    await svc.draw(roomId, key, { expectedVersion: s.room.version });
    expect(await code(svc.draw(roomId, key, { expectedVersion: s.room.version }))).toBe('CONFLICT');
  });

  it('cannot lock before drawing, nor add people / rules after lock', async () => {
    let s = await svc.getRoom(roomId, key);
    expect(await code(svc.lock(roomId, key, { expectedVersion: s.room.version }))).toBe('BAD_STATE');
    s = await svc.draw(roomId, key, { expectedVersion: s.room.version });
    await svc.lock(roomId, key, { expectedVersion: s.room.version });
    expect(await code(svc.addParticipant(roomId, key, { name: 'Late' }))).toBe('BAD_STATE');
    expect(await code(svc.removeParticipant(roomId, key, ids[0]!))).toBe('BAD_STATE');
  });
});

describe('reveal privacy', () => {
  it('each token reveals only its own recipient; no other assignment data leaks', async () => {
    const s0 = await setup(make, 6);
    const s = await svc.draw(roomId, key, { expectedVersion: s0.room.version });
    const { links } = await svc.lock(roomId, key, { expectedVersion: s.room.version });
    const assignment = s.assignment!;
    const byId = new Map(s.participants.map((p) => [p.id, p]));
    for (const l of links) {
      const view = await svc.getReveal(l.token);
      expect(view.recipient.name).toBe(byId.get(assignment[l.participantId]!)!.name);
      expect(view.me.name).toBe(byId.get(l.participantId)!.name);
      const json = JSON.stringify(view);
      // the giver's identity must not be derivable: no ids, no other participants' names beyond me + recipient
      for (const p of s.participants) {
        if (p.id !== l.participantId && p.id !== assignment[l.participantId]) expect(json).not.toContain(p.name);
        expect(json).not.toContain(p.id);
      }
      expect(Object.keys(view).sort()).toEqual(['budgetCap', 'currency', 'exchangeDate', 'me', 'recipient', 'roomTitle', 'status']);
    }
  });

  it('stores only hashes of tokens and rejects malformed/unknown/revoked tokens', async () => {
    const s0 = await setup(make, 4);
    const s = await svc.draw(roomId, key, { expectedVersion: s0.room.version });
    const { links } = await svc.lock(roomId, key, { expectedVersion: s.room.version });
    const raw = await dump();
    for (const l of links) {
      expect(raw).not.toContain(l.token);
      expect(raw).toContain(await sha256Hex(l.token));
      expect(l.token.length).toBeGreaterThanOrEqual(43); // 256 bits base64url
    }
    expect(await code(svc.getReveal('short'))).toBe('NOT_FOUND');
    expect(await code(svc.getReveal('x'.repeat(50)))).toBe('NOT_FOUND');
    const fresh = await svc.reissueToken(roomId, key, links[0]!.participantId);
    expect(await code(svc.getReveal(links[0]!.token))).toBe('NOT_FOUND'); // old link revoked
    expect((await svc.getReveal(fresh.token)).me.name).toBeTruthy();
  });

  it('reveal is unavailable before lock', async () => {
    await setup(make, 3);
    expect(await code(svc.getReveal('a'.repeat(43)))).toBe('NOT_FOUND');
  });

  it('participants can update only their own wishlist via token', async () => {
    const s0 = await setup(make, 4);
    const s = await svc.draw(roomId, key, { expectedVersion: s0.room.version });
    const { links } = await svc.lock(roomId, key, { expectedVersion: s.room.version });
    await svc.updateOwnWishlist(links[0]!.token, { categories: ['Books'], note: 'hi' });
    const after = await svc.getRoom(roomId, key);
    expect(after.participants.find((p) => p.id === links[0]!.participantId)!.wishlist.categories).toEqual(['Books']);
    expect(after.participants.find((p) => p.id === links[1]!.participantId)!.wishlist.categories).toEqual([]);
    expect(await code(svc.updateOwnWishlist(links[0]!.token, { categories: ['Weapons' as never] }))).toBe('VALIDATION');
  });
});

describe('dropout through the service', () => {
  it('repairs after lock: only necessary edges change, old token revoked, audit has no mappings', async () => {
    const s0 = await setup(make, 6);
    const s = await svc.draw(roomId, key, { expectedVersion: s0.room.version });
    const { snapshot, links } = await svc.lock(roomId, key, { expectedVersion: s.room.version });
    const before = snapshot.assignment!;
    const gone = ids[2]!;
    const out = await svc.dropout(roomId, key, { participantIds: [gone], expectedVersion: snapshot.room.version });
    expect(out.persisted).toBe(true);
    expect(out.snapshot.room.status).toBe('REPAIRED');
    const after = out.snapshot.assignment!;
    expect(gone in after).toBe(false);
    const changed = Object.keys(after).filter((g) => after[g] !== before[g]);
    // A mutual swap with the leaver needs 2 changes, otherwise 1: so check consistency with the engine's report.
    expect(out.repair.status).toBe('repaired');
    expect(changed.length).toBeGreaterThanOrEqual(1);
    expect(changed.length).toBeLessThanOrEqual(2);
    if (out.repair.status === 'repaired') expect(out.repair.changedCount).toBe(changed.length);
    expect(out.snapshot.stats.repairedRelationships).toBe(changed.length);
    for (const g of Object.keys(after)) if (!changed.includes(g)) expect(after[g]).toBe(before[g]);
    expect(await code(svc.getReveal(links.find((l) => l.participantId === gone)!.token))).toBe('NOT_FOUND');
    for (const e of out.snapshot.audit) for (const id of ids) expect(e.message).not.toContain(id);
    // survivors' reveal links still work and reflect the repaired assignment
    for (const l of links.filter((x) => x.participantId !== gone)) {
      const v = await svc.getReveal(l.token);
      const rec = out.snapshot.participants.find((p) => p.id === after[l.participantId])!;
      expect(v.recipient.name).toBe(rec.name);
    }
  });

  it('infeasible repair persists nothing but an audit entry', async () => {
    ({ svc, dump } = await make());
    const r = await svc.createRoom({ title: 'T', exchangeDate: '2026-12-24', budgetCap: 10 });
    let sn = await svc.getRoom(r.roomId, r.organiserKey);
    for (const n of ['A', 'B', 'C']) sn = await svc.addParticipant(r.roomId, r.organiserKey, { name: n });
    const [a, b, c] = sn.participants.map((p) => p.id) as [string, string, string];
    sn = await svc.addExclusion(r.roomId, r.organiserKey, { a, b, bidirectional: false });
    sn = await svc.draw(r.roomId, r.organiserKey, { expectedVersion: sn.room.version });
    ({ snapshot: sn } = await svc.lock(r.roomId, r.organiserKey, { expectedVersion: sn.room.version }));
    const before = sn.assignment;
    const out = await svc.dropout(r.roomId, r.organiserKey, { participantIds: [c], expectedVersion: sn.room.version });
    expect(out.repair.status).toBe('impossible');
    expect(out.persisted).toBe(false);
    expect(out.snapshot.assignment).toEqual(before);
    expect(out.snapshot.stats.active).toBe(3);
    expect(out.snapshot.room.status).toBe('LOCKED');
  });
});
});
