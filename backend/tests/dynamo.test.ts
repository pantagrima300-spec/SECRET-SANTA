import { describe, expect, it } from 'vitest';
import { DynamoRateLimiter } from '../src/api/rateLimit';
import { DynamoRepository } from '../src/database/dynamoRepository';
import { SantaCore } from '../src/services/core';
import { sha256Hex } from '../src/services/crypto';
import { ServiceError } from '../src/types/domain';
import { FakeDynamo } from '../src/dev/fakeDynamo';

const fresh = () => {
  const db = new FakeDynamo();
  const repo = new DynamoRepository(db, 't');
  return { db, repo, svc: new SantaCore(repo) };
};
const code = async (p: Promise<unknown>) => (await p.then(() => null, (e: ServiceError) => e.code)) as string | null;

async function room(svc: SantaCore, n: number) {
  const { roomId, organiserKey: key } = await svc.createRoom({ title: 'D', exchangeDate: '2026-12-24', budgetCap: 10 });
  let snap = await svc.getRoom(roomId, key);
  for (let i = 0; i < n; i++) snap = await svc.addParticipant(roomId, key, { name: `P${i}` });
  return { roomId, key, snap };
}

describe('DynamoDB repository (emulated)', () => {
  it('serialises concurrent draws: exactly one wins, the other gets CONFLICT', async () => {
    const { svc } = fresh();
    const { roomId, key, snap } = await room(svc, 5);
    const results = await Promise.allSettled([
      svc.draw(roomId, key, { expectedVersion: snap.room.version }),
      svc.draw(roomId, key, { expectedVersion: snap.room.version }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as ServiceError).code).toBe('CONFLICT');
  });

  it('auto-retries benign races for unconditioned writes (parallel adds all succeed)', async () => {
    const { svc } = fresh();
    const { roomId, key } = await room(svc, 0);
    await Promise.all([0, 1, 2].map((i) => svc.addParticipant(roomId, key, { name: `Racer ${i}` })));
    expect((await svc.getRoom(roomId, key)).participants).toHaveLength(3);
  });

  it('a conflicting commit changes nothing (all-or-nothing)', async () => {
    const { db, repo, svc } = fresh();
    const { roomId, key } = await room(svc, 3);
    const before = await repo.load(roomId);
    const stale = structuredClone(before!);
    stale.room.version += 1;
    stale.participants[0]!.name = 'Hacked';
    await repo.commit({ before, after: stale, tokenPuts: [], tokenDeletes: [] }); // wins
    const snapshotAfterWin = db.dump();
    const loser = structuredClone(before!);
    loser.room.version += 1;
    loser.participants[1]!.name = 'Loser';
    loser.participants.push({ ...loser.participants[0]!, id: 'u_extra', name: 'Extra' });
    await expect(repo.commit({ before, after: loser, tokenPuts: [{ hash: 'h', roomId, participantId: 'u_extra' }], tokenDeletes: [] })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(db.dump()).toBe(snapshotAfterWin);
    expect((await svc.getRoom(roomId, key)).participants.map((p) => p.name)).not.toContain('Extra');
  });

  it('roundtrips a room larger than one query page, preserving order', async () => {
    const { svc } = fresh(); // emulator pages at 7 items
    const { roomId, key, snap } = await room(svc, 20);
    const loaded = await svc.getRoom(roomId, key);
    expect(loaded.participants.map((p) => p.name)).toEqual(snap.participants.map((p) => p.name));
    expect(loaded.audit.length).toBe(1);
  });

  it('a maximum-size room (50) draws, locks and repairs within the 100-item transaction limit', async () => {
    const { db, svc } = fresh();
    const { roomId, key, snap } = await room(svc, 50);
    expect(await code(svc.addParticipant(roomId, key, { name: 'One too many' }))).toBe('VALIDATION');
    const drawn = await svc.draw(roomId, key, { expectedVersion: snap.room.version });
    const { snapshot, links } = await svc.lock(roomId, key, { expectedVersion: drawn.room.version });
    expect(links).toHaveLength(50);
    const out = await svc.dropout(roomId, key, { participantIds: snapshot.participants.slice(0, 10).map((p) => p.id), expectedVersion: snapshot.room.version });
    expect(out.persisted).toBe(true);
    expect(db.maxTxItems).toBeLessThanOrEqual(100);
    expect(out.snapshot.stats.active).toBe(40);
  });

  it('stores only token hashes and deletes the lookup item when a token is revoked', async () => {
    const { db, svc } = fresh();
    const { roomId, key, snap } = await room(svc, 4);
    const drawn = await svc.draw(roomId, key, { expectedVersion: snap.room.version });
    const { links } = await svc.lock(roomId, key, { expectedVersion: drawn.room.version });
    const old = links[0]!;
    const oldHash = await sha256Hex(old.token);
    expect(db.dump()).toContain(oldHash);
    expect(db.dump()).not.toContain(old.token);
    const fresher = await svc.reissueToken(roomId, key, old.participantId);
    expect(db.dump()).not.toContain(oldHash);
    expect(db.dump()).toContain(await sha256Hex(fresher.token));
  });

  it('does not rewrite unchanged items', async () => {
    const { db, svc } = fresh();
    const { roomId, key } = await room(svc, 10);
    const before = db.maxTxItems;
    await svc.addParticipant(roomId, key, { name: 'Later' });
    // META + the new USER item + audit-free: a tiny transaction regardless of room size
    expect(db.maxTxItems).toBeLessThanOrEqual(Math.max(before, 3));
  });
});

describe('participant wishlist edits', () => {
  it('do not bump the room version, but still fail safe against a concurrent organiser change', async () => {
    const { svc } = fresh();
    const { roomId, key, snap } = await room(svc, 4);
    const drawn = await svc.draw(roomId, key, { expectedVersion: snap.room.version });
    const { snapshot, links } = await svc.lock(roomId, key, { expectedVersion: drawn.room.version });
    await svc.updateOwnWishlist(links[0]!.token, { note: 'first' });
    await svc.updateOwnWishlist(links[1]!.token, { note: 'second' });
    const after = await svc.getRoom(roomId, key);
    expect(after.room.version).toBe(snapshot.room.version); // organiser's expectedVersion is still valid
    // racing an organiser write: both succeed, neither is lost
    await Promise.all([
      svc.updateOwnWishlist(links[2]!.token, { note: 'third' }),
      svc.updateParticipant(roomId, key, links[3]!.participantId, { tags: ['vip'] }),
    ]);
    const end = await svc.getRoom(roomId, key);
    const note = (pid: string) => end.participants.find((p) => p.id === pid)!.wishlist.note;
    expect(note(links[2]!.participantId)).toBe('third');
    expect(end.participants.find((p) => p.id === links[3]!.participantId)!.tags).toEqual(['vip']);
  });
});

describe('DynamoRateLimiter', () => {
  it('counts per scope+subject, hashes the IP, and resets in the next window', async () => {
    const db = new FakeDynamo();
    let now = 1_000_000;
    const rl = new DynamoRateLimiter(db, 't', () => now, () => {});
    for (let i = 0; i < 3; i++) expect(await rl.hit('reveal', '10.0.0.1', 3, 60)).toBe(true);
    expect(await rl.hit('reveal', '10.0.0.1', 3, 60)).toBe(false);
    expect(await rl.hit('reveal', '10.0.0.2', 3, 60)).toBe(true);
    expect(db.dump()).not.toContain('10.0.0.1');
    now += 61_000;
    expect(await rl.hit('reveal', '10.0.0.1', 3, 60)).toBe(true);
  });

  it('fails open (and logs without the subject) when DynamoDB errors', async () => {
    const logs: string[] = [];
    const rl = new DynamoRateLimiter({ send: async () => { throw new Error('boom'); } }, 't', Date.now, (m) => logs.push(m));
    expect(await rl.hit('reveal', '10.9.9.9', 1, 60)).toBe(true);
    expect(logs.join()).not.toContain('10.9.9.9');
  });
});
