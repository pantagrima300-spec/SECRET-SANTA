import type { DocClient } from '../database/dynamoRepository';

type Item = Record<string, unknown>;
const k = (pk: unknown, sk: unknown) => `${String(pk)}\u0000${String(sk)}`;

function assertNoUndefined(v: unknown, path = 'item'): void {
  if (v === undefined) throw Object.assign(new Error(`undefined value at ${path}`), { name: 'ValidationException' });
  if (v && typeof v === 'object') for (const [key, val] of Object.entries(v)) assertNoUndefined(val, `${path}.${key}`);
}

/**
 * In-memory emulation of the DynamoDB document-client operations the app uses:
 * Query (paged), Get, TransactWrite (all-or-nothing, 100-item cap, duplicate-key rejection,
 * the two condition expressions we use), and Update ADD for the rate limiter.
 * It is an emulation written for these tests, not DynamoDB itself.
 */
export class FakeDynamo implements DocClient {
  private table = new Map<string, Item>();
  /** Page size for Query, small to exercise pagination. */
  pageSize = 7;
  transactions = 0;
  /** Largest transaction (item count) seen, to check we stay under the 100-item limit. */
  maxTxItems = 0;

  dump(): string {
    return JSON.stringify([...this.table.values()]);
  }
  count(): number {
    return this.table.size;
  }

  async send(command: unknown): Promise<any> {
    const cmd = command as { constructor: { name: string }; input: any };
    const name = cmd.constructor.name;
    const input = cmd.input;
    switch (name) {
      case 'QueryCommand': {
        const pk = input.ExpressionAttributeValues[':pk'];
        const all = [...this.table.values()].filter((i) => i['PK'] === pk).sort((a, b) => String(a['SK']).localeCompare(String(b['SK'])));
        let start = 0;
        if (input.ExclusiveStartKey) start = all.findIndex((i) => i['SK'] === input.ExclusiveStartKey.SK) + 1;
        const page = all.slice(start, start + this.pageSize);
        const more = start + this.pageSize < all.length;
        return {
          Items: structuredClone(page),
          ...(more ? { LastEvaluatedKey: { PK: pk, SK: page[page.length - 1]!['SK'] } } : {}),
        };
      }
      case 'GetCommand': {
        const it = this.table.get(k(input.Key.PK, input.Key.SK));
        return { Item: it ? structuredClone(it) : undefined };
      }
      case 'TransactWriteCommand':
        return this.transact(input.TransactItems as any[]);
      case 'UpdateCommand': {
        const key = k(input.Key.PK, input.Key.SK);
        const cur: Item = this.table.get(key) ?? { PK: input.Key.PK, SK: input.Key.SK, hits: 0 };
        cur['hits'] = Number(cur['hits'] ?? 0) + Number(input.ExpressionAttributeValues[':one']);
        cur['ttl'] = input.ExpressionAttributeValues[':ttl'];
        this.table.set(key, cur);
        return { Attributes: { hits: cur['hits'] } };
      }
      default:
        throw new Error(`FakeDynamo: unsupported command ${name}`);
    }
  }

  private transact(items: any[]): Record<string, never> {
    const cancel = (why: string) => Object.assign(new Error(`Transaction cancelled: ${why}`), { name: 'TransactionCanceledException' });
    if (items.length > 100) throw Object.assign(new Error('Member must have length less than or equal to 100'), { name: 'ValidationException' });
    const seen = new Set<string>();
    for (const op of items) {
      const spec = op.Put ?? op.Delete ?? op.ConditionCheck;
      const key = op.Put ? k(spec.Item.PK, spec.Item.SK) : k(spec.Key.PK, spec.Key.SK);
      if (seen.has(key)) throw Object.assign(new Error('Transaction request cannot include multiple operations on one item'), { name: 'ValidationException' });
      seen.add(key);
      if (op.Put) assertNoUndefined(op.Put.Item);
    }
    // evaluate every condition before applying anything
    for (const op of items) {
      const put = op.Put ?? op.ConditionCheck;
      if (!put?.ConditionExpression) continue;
      const target = op.Put ? put.Item : put.Key;
      const cur = this.table.get(k(target.PK, target.SK));
      if (put.ConditionExpression === 'attribute_not_exists(PK)') {
        if (cur) throw cancel('item exists');
      } else if (put.ConditionExpression === '#v = :before') {
        if (!cur || cur['version'] !== put.ExpressionAttributeValues[':before']) throw cancel('version mismatch');
      } else {
        throw new Error(`FakeDynamo: unsupported condition ${put.ConditionExpression}`);
      }
    }
    this.transactions++;
    this.maxTxItems = Math.max(this.maxTxItems, items.length);
    for (const op of items) {
      if (op.Put) this.table.set(k(op.Put.Item.PK, op.Put.Item.SK), structuredClone(op.Put.Item));
      else if (op.Delete) this.table.delete(k(op.Delete.Key.PK, op.Delete.Key.SK));
    }
    return {};
  }
}
