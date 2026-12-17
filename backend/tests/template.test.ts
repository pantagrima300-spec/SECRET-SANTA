import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { routes } from '../src/api/routes';

const TEMPLATE = path.resolve(__dirname, '../../infrastructure/template.yaml');
// CloudFormation short-form tags (!Ref, !Sub, ...) are not plain YAML; strip them, we only inspect structure.
const raw = readFileSync(TEMPLATE, 'utf8').replace(/!(Ref|GetAtt|Sub|Not|Equals)\b/g, '');
const tpl = parse(raw) as { Parameters: Record<string, any>; Resources: Record<string, any> };
const functions = Object.entries(tpl.Resources).filter(([, r]) => r.Type === 'AWS::Serverless::Function');
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

describe('infrastructure/template.yaml stays in sync with the code', () => {
  it('has exactly one function per API route, with matching method, path and handler', () => {
    expect(functions).toHaveLength(routes.length);
    for (const r of routes) {
      const fn = tpl.Resources[`${cap(r.name)}Function`];
      expect(fn, `missing function for route ${r.name}`).toBeDefined();
      const ev = fn.Properties.Events.Http.Properties;
      expect(ev.Method).toBe(r.method.toLowerCase());
      expect(ev.Path).toBe(r.path);
      expect(fn.Properties.Handler).toBe(`${r.name}.handler`);
      const entry = fn.Metadata.BuildProperties.EntryPoints[0] as string;
      expect(existsSync(path.resolve(__dirname, '..', entry)), `${entry} must exist`).toBe(true);
    }
  });

  it('grants each function only table-scoped DynamoDB actions: no wildcards, no Scan, no admin actions', () => {
    for (const [name, fn] of functions) {
      const statements = fn.Properties.Policies.flatMap((p: any) => p.Statement);
      for (const s of statements) {
        const actions: string[] = [].concat(s.Action);
        for (const a of actions) {
          expect(a, `${name}: ${a}`).toMatch(/^dynamodb:(Query|GetItem|PutItem|DeleteItem|UpdateItem|ConditionCheckItem)$/);
        }
        expect(s.Resource).toBe('Table.Arn'); // table only, never "*"
        expect(s.Effect).toBe('Allow');
      }
    }
  });

  it('read-only routes cannot write and organiser routes cannot touch the rate-limiter write path', () => {
    const actions = (n: string) => tpl.Resources[`${cap(n)}Function`].Properties.Policies[0].Statement[0].Action as string[];
    for (const n of ['getRoom', 'validate']) expect(actions(n)).toEqual(['dynamodb:Query']);
    for (const r of routes.filter((x) => x.auth === 'organiser' && x.method !== 'GET')) {
      expect(actions(r.name)).not.toContain('dynamodb:UpdateItem');
      expect(actions(r.name)).not.toContain('dynamodb:GetItem');
    }
  });

  it('uses provisioned DynamoDB capacity within the 25 RCU / 25 WCU Always Free allowance, with TTL on', () => {
    const t = tpl.Resources['Table'].Properties;
    expect(t.BillingMode).toBe('PROVISIONED');
    expect(tpl.Parameters['TableReadCapacity'].MaxValue).toBeLessThanOrEqual(25);
    expect(tpl.Parameters['TableWriteCapacity'].MaxValue).toBeLessThanOrEqual(25);
    expect(tpl.Parameters['TableReadCapacity'].Default).toBeLessThanOrEqual(25);
    expect(tpl.Parameters['TableWriteCapacity'].Default).toBeLessThanOrEqual(25);
    expect(t.TimeToLiveSpecification).toEqual({ AttributeName: 'ttl', Enabled: true });
    expect(t.PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled).toBe(false);
  });

  it('never logs request paths (tokens live in the URL) and never allows a wildcard CORS origin', () => {
    const api = tpl.Resources['Api'].Properties;
    expect(api.AccessLogSetting).toBeUndefined();
    for (const m of api.MethodSettings) {
      expect(m.DataTraceEnabled).toBe(false);
      expect(m.LoggingLevel).toBe('OFF');
    }
    const pattern = new RegExp(tpl.Parameters['AllowedOrigin'].AllowedPattern);
    expect(pattern.test('https://app.example.com')).toBe(true);
    expect(pattern.test('*')).toBe(false);
    expect(pattern.test('https://app.example.com/')).toBe(false);
    expect(api.Cors.AllowOrigin).toContain('AllowedOrigin');
  });

  it('keeps log retention bounded (no never-expiring log groups)', () => {
    expect(tpl.Resources['ApiLogGroup'].Properties.RetentionInDays).toBeDefined();
  });
});
