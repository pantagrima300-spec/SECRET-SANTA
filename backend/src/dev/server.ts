/**
 * Local development API server.
 *
 * Serves the SAME request pipeline the Lambda handlers use (`dispatch` -> `SantaCore` -> `DynamoRepository`),
 * but over an in-memory DynamoDB emulator. It is NOT AWS: data lives in this process and disappears on restart.
 */
import { createServer as createHttpServer, type Server } from 'node:http';
import { baseHeaders } from '../api/http';
import { MemoryRateLimiter, type RateLimiter } from '../api/rateLimit';
import { dispatch, type ApiDeps } from '../api/routes';
import { DynamoRepository, type DocClient } from '../database/dynamoRepository';
import { SantaCore } from '../services/core';
import { FakeDynamo } from './fakeDynamo';
import { ensureTable, localDocClient } from './localDynamo';

export function createDevDeps(allowedOrigin: string, limiter?: RateLimiter, db: DocClient = new FakeDynamo(), table = 'dev-table'): ApiDeps {
  return {
    core: new SantaCore(new DynamoRepository(db, table)),
    limiter: limiter ?? new MemoryRateLimiter(),
    allowedOrigin,
    log: (m) => console.error(m),
  };
}

export function createServer(deps: ApiDeps): Server {
  return createHttpServer((req, res) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= 128 * 1024) chunks.push(c);
    });
    req.on('end', async () => {
      try {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            ...baseHeaders(deps.allowedOrigin),
            'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type,Authorization',
          }).end();
          return;
        }
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
        const path = new URL(req.url ?? '/', 'http://localhost').pathname;
        const out = await dispatch(deps, {
          method: req.method ?? 'GET',
          path,
          headers,
          body: size > 0 ? Buffer.concat(chunks).toString('utf8') : null,
          ip: req.socket.remoteAddress ?? 'unknown',
        });
        res.writeHead(out.statusCode, out.headers).end(out.body);
      } catch {
        res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":{"code":"INTERNAL","message":"Something went wrong."}}');
      }
    });
  });
}

// Run directly: `npm run dev:api`
if (process.argv[1] && /server\.(c|m)?js$/.test(process.argv[1])) {
  const port = Number(process.env['PORT'] ?? 4000);
  const origin = process.env['ALLOWED_ORIGIN'] ?? 'http://localhost:3000';
  const endpoint = process.env['DYNAMODB_ENDPOINT'];
  void (async () => {
    let deps: ApiDeps;
    let backend: string;
    if (endpoint) {
      const db = localDocClient(endpoint);
      await ensureTable(db, 'secretsanta-local');
      deps = createDevDeps(origin, undefined, db, 'secretsanta-local');
      backend = `DynamoDB Local at ${endpoint} (local engine, not AWS)`;
    } else {
      deps = createDevDeps(origin);
      backend = 'in-memory DynamoDB EMULATOR (not AWS; data lost on restart)';
    }
    createServer(deps).listen(port, () => console.log(`Local API on http://localhost:${port}  storage: ${backend}  CORS origin: ${origin}`));
  })();
}
