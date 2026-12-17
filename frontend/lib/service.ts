import { HttpSantaService } from '@shared/services/httpService';
import { LocalSantaService, MemoryStore } from '@shared/services/localService';
import type { SantaService } from '@shared/types/domain';

let instance: SantaService | null = null;

/** Both are inlined at build time by Next.js. */
const API_URL = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '') || '';
const API_KIND = process.env.NEXT_PUBLIC_API_KIND?.trim() || '';

/**
 * Backend selection:
 *  - NEXT_PUBLIC_API_URL unset            -> LOCAL DEMO (data stays in this browser).
 *  - NEXT_PUBLIC_API_URL + API_KIND=emulator -> LOCAL API (the dev server with an in-memory DynamoDB emulator).
 *  - NEXT_PUBLIC_API_URL only             -> LIVE AWS (assumed to be the deployed API Gateway URL).
 */
export function getService(): SantaService {
  if (!instance) {
    if (API_URL) instance = new HttpSantaService(API_URL);
    else instance = new LocalSantaService(typeof window !== 'undefined' ? window.localStorage : new MemoryStore());
  }
  return instance;
}

export type EnvLabel = 'LOCAL DEMO' | 'LOCAL API (EMULATED)' | 'LIVE AWS';
export type EnvStatus = { mode: 'local' | 'emulator' | 'aws'; label: EnvLabel; detail: string };

export function getEnvStatus(): EnvStatus {
  if (!API_URL) return { mode: 'local', label: 'LOCAL DEMO', detail: 'Data lives in this browser only. No network calls are made.' };
  if (API_KIND === 'emulator')
    return { mode: 'emulator', label: 'LOCAL API (EMULATED)', detail: 'Talking to the local dev API. DynamoDB is an in-memory emulator, not AWS.' };
  return { mode: 'aws', label: 'LIVE AWS', detail: 'Connected to the configured API endpoint.' };
}
