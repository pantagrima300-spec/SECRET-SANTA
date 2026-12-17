import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { DynamoRepository } from '../database/dynamoRepository';
import { SantaCore } from '../services/core';
import { DynamoRateLimiter } from './rateLimit';
import { handleRoute, routeByName, type ApiDeps } from './routes';

let cached: ApiDeps | null = null;

/** Built once per Lambda container (warm invocations reuse the client). */
export function getDeps(): ApiDeps {
  if (cached) return cached;
  const table = process.env['TABLE_NAME'];
  if (!table) throw new Error('TABLE_NAME is not configured');
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  cached = {
    core: new SantaCore(new DynamoRepository(db, table)),
    limiter: new DynamoRateLimiter(db, table),
    allowedOrigin: process.env['ALLOWED_ORIGIN'] ?? 'http://localhost:3000',
  };
  return cached;
}

/** Wraps one named route as an API Gateway (REST, proxy integration) Lambda handler. */
export function lambdaFor(routeName: string, depsFactory: () => ApiDeps = getDeps) {
  const route = routeByName(routeName);
  return async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    const deps = depsFactory();
    const body = event.body && event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    return handleRoute(deps, route, {
      method: event.httpMethod,
      params: Object.fromEntries(Object.entries(event.pathParameters ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string')),
      headers: event.headers ?? {},
      body: body ?? null,
      ip: event.requestContext?.identity?.sourceIp ?? 'unknown',
    });
  };
}
