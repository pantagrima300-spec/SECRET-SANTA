import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DocClient } from '../database/dynamoRepository';
import { sha256Hex } from '../services/crypto';

export interface RateLimiter {
  /** Records one hit. Returns false when `limit` hits in the current window is exceeded. */
  hit(scope: string, subject: string, limit: number, windowSec: number): Promise<boolean>;
}

export class MemoryRateLimiter implements RateLimiter {
  private counts = new Map<string, number>();
  constructor(private readonly nowMs: () => number = () => Date.now()) {}
  async hit(scope: string, subject: string, limit: number, windowSec: number) {
    const bucket = Math.floor(this.nowMs() / 1000 / windowSec);
    const k = `${scope}|${subject}|${bucket}`;
    const n = (this.counts.get(k) ?? 0) + 1;
    this.counts.set(k, n);
    return n <= limit;
  }
}

/**
 * Fixed-window counter in the main table (one UpdateItem per request, TTL-expired).
 * The caller's IP is hashed before storage. If DynamoDB itself errors we fail OPEN (allow)
 * so an outage of the limiter cannot lock everyone out; API Gateway stage throttling is the hard backstop.
 */
export class DynamoRateLimiter implements RateLimiter {
  constructor(
    private readonly db: DocClient,
    private readonly table: string,
    private readonly nowMs: () => number = () => Date.now(),
    private readonly log: (m: string) => void = console.error,
  ) {}

  async hit(scope: string, subject: string, limit: number, windowSec: number): Promise<boolean> {
    const bucket = Math.floor(this.nowMs() / 1000 / windowSec);
    const who = (await sha256Hex(subject)).slice(0, 32);
    try {
      const out = await this.db.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { PK: `RL#${scope}#${who}`, SK: `W#${bucket}` },
          UpdateExpression: 'ADD hits :one SET #ttl = :ttl',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':one': 1, ':ttl': (bucket + 2) * windowSec },
          ReturnValues: 'UPDATED_NEW',
        }),
      );
      return Number(out.Attributes?.hits ?? 1) <= limit;
    } catch {
      this.log(`rate limiter unavailable scope=${scope}`);
      return true;
    }
  }
}
