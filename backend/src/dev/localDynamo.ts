/** Helpers for talking to DynamoDB Local (a free Amazon-provided DynamoDB engine for development). NOT AWS. */
import { CreateTableCommand, DescribeTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';

export function localDocClient(endpoint: string): DynamoDBDocumentClient {
  // Dummy credentials: DynamoDB Local ignores them, and they are not real AWS keys.
  const client = new DynamoDBClient({ endpoint, region: 'local', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
  return DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
}

/** Same key schema as infrastructure/template.yaml (PK/SK strings). Idempotent. */
export async function ensureTable(db: DynamoDBDocumentClient, table: string): Promise<void> {
  try {
    await db.send(new DescribeTableCommand({ TableName: table }));
    return;
  } catch {
    /* not found: create it */
  }
  await db.send(
    new CreateTableCommand({
      TableName: table,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [
        { AttributeName: 'PK', AttributeType: 'S' },
        { AttributeName: 'SK', AttributeType: 'S' },
      ],
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
    }),
  );
}

export async function dumpTable(db: DynamoDBDocumentClient, table: string): Promise<string> {
  const out = await db.send(new ScanCommand({ TableName: table }));
  return JSON.stringify(out.Items ?? []);
}

export async function isReachable(endpoint: string): Promise<boolean> {
  try {
    await fetch(endpoint, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}
