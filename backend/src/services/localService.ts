import { ServiceError } from '../types/domain';
import { SantaCore } from './core';
import type { Commit, RoomRecord, RoomRepository } from './repository';

export { constantTimeEqual, randomToken, sha256Hex } from './crypto';
export { WISHLIST_CATEGORIES } from '../types/domain';
export type { WishlistCategory } from '../types/domain';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class MemoryStore implements KeyValueStore {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

interface Db {
  rooms: Record<string, RoomRecord>;
  tokens: Record<string, { roomId: string; participantId: string }>;
}

const DB_KEY = 'sss:v1:db';

/** Repository over a key-value store (localStorage in the browser demo). One JSON blob, written atomically per commit. */
export class LocalRepository implements RoomRepository {
  constructor(private readonly store: KeyValueStore) {}

  private read(): Db {
    const raw = this.store.getItem(DB_KEY);
    return raw ? (JSON.parse(raw) as Db) : { rooms: {}, tokens: {} };
  }

  async load(roomId: string): Promise<RoomRecord | null> {
    const rec = this.read().rooms[roomId];
    return rec ? structuredClone(rec) : null;
  }

  async commit(c: Commit): Promise<void> {
    // No awaits between read and write: this section cannot interleave with another commit.
    const db = this.read();
    const stored = db.rooms[c.after.room.id];
    if (c.before === null ? stored !== undefined : stored?.room.version !== c.before.room.version) {
      throw new ServiceError('CONFLICT', 'The room changed while saving. Reload and try again.');
    }
    for (const h of c.tokenDeletes) delete db.tokens[h];
    for (const t of c.tokenPuts) db.tokens[t.hash] = { roomId: t.roomId, participantId: t.participantId };
    db.rooms[c.after.room.id] = structuredClone(c.after);
    this.store.setItem(DB_KEY, JSON.stringify(db));
  }

  async findToken(hash: string) {
    return this.read().tokens[hash] ?? null;
  }
}

/**
 * Local demo service. Uses the real matching/repair engine and the same business rules as the
 * AWS backend (SantaCore). NOT a security boundary: anyone with the browser profile can read the store.
 */
export class LocalSantaService extends SantaCore {
  constructor(store: KeyValueStore, now: () => Date = () => new Date()) {
    super(new LocalRepository(store), now, 'local');
  }
}
