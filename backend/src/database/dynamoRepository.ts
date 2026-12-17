import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { Assignment } from '../types';
import { ServiceError, type AuditEvent, type ExclusionRuleRecord, type Participant, type Room } from '../types/domain';
import type { Commit, RoomRecord, RoomRepository } from '../services/repository';

/** Minimal surface of DynamoDBDocumentClient we use (lets tests inject an emulator). */
export interface DocClient {
  send(command: unknown): Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * Single-table layout (PK, SK):
 *   ROOM#<id>   META                       room metadata, organiser key hash, token hashes, `version`
 *   ROOM#<id>   USER#<userId>              participant
 *   ROOM#<id>   RULE#<fromId>#<toId>       exclusion rule (bidirectional flag on the item)
 *   ROOM#<id>   MATCH#<giverId>            assignment for one giver
 *   ROOM#<id>   AUDIT#<at>#<seq>#<id>      append-only audit event
 *   TOKEN#<sha256(token)>  REVEAL          token -> room/participant lookup
 * Every write is one TransactWriteItems guarded by `version` on META, so concurrent
 * draws/repairs can never silently overwrite each other.
 */
const MAX_TX_ITEMS = 100;

const roomPk = (id: string) => `ROOM#${id}`;
const tokenPk = (hash: string) => `TOKEN#${hash}`;

type Item = Record<string, unknown>;

/** Key-order independent comparison so unchanged items are not rewritten. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Item)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const strip = <T>(item: Item): T => {
  const { PK, SK, entity, ...rest } = item;
  void PK;
  void SK;
  void entity;
  return rest as T;
};

/** Flatten a RoomRecord into its DynamoDB items, keyed by SK. */
function toItems(rec: RoomRecord): Map<string, Item> {
  const pk = roomPk(rec.room.id);
  const m = new Map<string, Item>();
  m.set('META', {
    PK: pk,
    SK: 'META',
    entity: 'ROOM',
    version: rec.room.version,
    room: rec.room,
    organiserKeyHash: rec.organiserKeyHash,
    repairedEdges: rec.repairedEdges,
    tokenHashes: rec.tokenHashes,
  });
  for (const p of rec.participants) m.set(`USER#${p.id}`, { PK: pk, SK: `USER#${p.id}`, entity: 'USER', ...p });
  rec.exclusions.forEach((r, i) =>
    m.set(`RULE#${r.a}#${r.b}`, { PK: pk, SK: `RULE#${r.a}#${r.b}`, entity: 'RULE', ord: i, ...r }),
  );
  for (const [giver, receiver] of Object.entries(rec.assignment ?? {})) {
    m.set(`MATCH#${giver}`, { PK: pk, SK: `MATCH#${giver}`, entity: 'MATCH', giver, receiver });
  }
  rec.audit.forEach((e, i) => {
    const sk = `AUDIT#${e.at}#${String(i).padStart(4, '0')}#${e.id}`;
    m.set(sk, { PK: pk, SK: sk, entity: 'AUDIT', ...e });
  });
  return m;
}

function fromItems(items: Item[]): RoomRecord | null {
  const meta = items.find((i) => i['SK'] === 'META');
  if (!meta) return null;
  const participants = items
    .filter((i) => i['entity'] === 'USER')
    .map((i) => strip<Participant>(i))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const exclusions = items
    .filter((i) => i['entity'] === 'RULE')
    .sort((a, b) => Number(a['ord']) - Number(b['ord']))
    .map((i) => {
      const { ord, ...rest } = strip<ExclusionRuleRecord & { ord: number }>(i);
      void ord;
      return rest as ExclusionRuleRecord;
    });
  const matches = items.filter((i) => i['entity'] === 'MATCH');
  const assignment: Assignment | null = matches.length
    ? Object.fromEntries(matches.map((i) => [String(i['giver']), String(i['receiver'])]))
    : null;
  const audit = items
    .filter((i) => i['entity'] === 'AUDIT')
    .sort((a, b) => String(a['SK']).localeCompare(String(b['SK'])))
    .map((i) => strip<AuditEvent>(i));
  return {
    room: meta['room'] as Room,
    participants,
    exclusions,
    assignment,
    audit,
    organiserKeyHash: String(meta['organiserKeyHash']),
    repairedEdges: Number(meta['repairedEdges'] ?? 0),
    tokenHashes: (meta['tokenHashes'] as Record<string, string>) ?? {},
  };
}

export class DynamoRepository implements RoomRepository {
  constructor(
    private readonly db: DocClient,
    private readonly table: string,
  ) {}

  async load(roomId: string): Promise<RoomRecord | null> {
    const items: Item[] = [];
    let key: Item | undefined;
    do {
      const out = await this.db.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'PK = :pk',
          ExpressionAttributeValues: { ':pk': roomPk(roomId) },
          ConsistentRead: true,
          ...(key ? { ExclusiveStartKey: key } : {}),
        }),
      );
      items.push(...((out.Items as Item[]) ?? []));
      key = out.LastEvaluatedKey as Item | undefined;
    } while (key);
    return fromItems(items);
  }

  async findToken(hash: string) {
    const out = await this.db.send(
      new GetCommand({ TableName: this.table, Key: { PK: tokenPk(hash), SK: 'REVEAL' }, ConsistentRead: true }),
    );
    const it = out.Item as Item | undefined;
    return it ? { roomId: String(it['roomId']), participantId: String(it['participantId']) } : null;
  }

  async commit(c: Commit): Promise<void> {
    const T = this.table;
    const after = toItems(c.after);
    const before = c.before ? toItems(c.before) : new Map<string, Item>();
    const tx: unknown[] = [];

    // 1. META: the optimistic-concurrency guard. Normal writes replace META with version+1.
    //    Writes that keep the version (participant wishlist edits) only assert it is still current.
    const meta = after.get('META')!;
    const guard = {
      ConditionExpression: '#v = :before',
      ExpressionAttributeNames: { '#v': 'version' },
      ExpressionAttributeValues: { ':before': c.before?.room.version },
    };
    if (!c.before) {
      tx.push({ Put: { TableName: T, Item: meta, ConditionExpression: 'attribute_not_exists(PK)' } });
    } else if (c.after.room.version === c.before.room.version) {
      tx.push({ ConditionCheck: { TableName: T, Key: { PK: roomPk(c.after.room.id), SK: 'META' }, ...guard } });
    } else {
      tx.push({ Put: { TableName: T, Item: meta, ...guard } });
    }

    // 2. Changed or new child items; 3. removed child items.
    for (const [sk, item] of after) {
      if (sk === 'META') continue;
      const prev = before.get(sk);
      if (!prev || stable(prev) !== stable(item)) tx.push({ Put: { TableName: T, Item: item } });
    }
    for (const sk of before.keys()) {
      if (sk !== 'META' && !after.has(sk)) tx.push({ Delete: { TableName: T, Key: { PK: roomPk(c.after.room.id), SK: sk } } });
    }

    // 4. Reveal-token lookups.
    for (const t of c.tokenPuts) {
      tx.push({
        Put: {
          TableName: T,
          Item: { PK: tokenPk(t.hash), SK: 'REVEAL', entity: 'TOKEN', roomId: t.roomId, participantId: t.participantId },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      });
    }
    for (const h of c.tokenDeletes) tx.push({ Delete: { TableName: T, Key: { PK: tokenPk(h), SK: 'REVEAL' } } });

    if (tx.length > MAX_TX_ITEMS) {
      throw new ServiceError('VALIDATION', 'This change is too large to apply atomically. Reduce the number of participants or rules.');
    }

    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: tx as never }));
    } catch (e) {
      const name = (e as { name?: string }).name;
      if (name === 'TransactionCanceledException' || name === 'TransactionConflictException') {
        throw new ServiceError('CONFLICT', 'The room changed while saving. Reload and try again.');
      }
      throw e;
    }
  }
}
