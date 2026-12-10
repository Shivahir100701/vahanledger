import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const sqlHost = process.env.SQL_HOST;
    const isUnixSocket = Boolean(sqlHost && sqlHost.startsWith('/'));
    const sqlPort = !isUnixSocket && process.env.SQL_PORT ? Number(process.env.SQL_PORT) : undefined;
    global._postgresPool = new Pool({
      host: sqlHost,
      ...(sqlPort && Number.isFinite(sqlPort) ? { port: sqlPort } : {}),
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 45000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: false,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (starting up)
  '08000', // connection_exception
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ECONNREFUSED',
  'ENOTFOUND',
]);

const TRANSIENT_MSG_PATTERNS = [
  'connection terminated unexpectedly',
  'connection terminated',
  'client has encountered a connection error',
  'the database system is starting up',
  'terminating connection due to administrator command',
  'econnreset',
  'etimedout',
  'econnrefused',
  'epipe',
];

export function isTransientDbError(error: unknown): boolean {
  let curr: unknown = error;
  for (let depth = 0; depth < 5 && curr && typeof curr === 'object'; depth++) {
    const obj = curr as { code?: unknown; message?: unknown; cause?: unknown };
    const code = typeof obj.code === 'string' ? obj.code.toUpperCase() : '';
    if (code && TRANSIENT_PG_CODES.has(code)) {
      return true;
    }
    const msg = typeof obj.message === 'string' ? obj.message.toLowerCase() : '';
    if (msg && TRANSIENT_MSG_PATTERNS.some((p) => msg.includes(p))) {
      return true;
    }
    curr = obj.cause;
  }
  return false;
}

export async function withDbRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 3
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientDbError(error) || attempt >= maxAttempts) {
        throw error;
      }
      const delayMs = attempt * 350;
      console.warn(
        `[ERP DB] Transient connection issue on attempt ${attempt}/${maxAttempts}; retrying in ${delayMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}
