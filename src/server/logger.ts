export type LogLevel = 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  module: string;
  event: string;
  companyId?: number | null;
  userId?: number | null;
  message: string;
  meta?: Record<string, unknown>;
}

const REDACT_KEYS = new Set([
  'password',
  'secret',
  'token',
  'apikey',
  'api_key',
  'authorization',
  'privatekey',
  'private_key',
  'encryptedcredentials',
  'encrypted_credentials',
  'encryptionkey',
  'encryption_key',
]);

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (REDACT_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else if (v instanceof Error) {
      out[k] = { name: v.name, message: v.message };
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function logServerEvent(
  level: LogLevel,
  module: string,
  event: string,
  message: string,
  options?: {
    companyId?: number | null;
    userId?: number | null;
    meta?: Record<string, unknown>;
  }
): void {
  const payload: StructuredLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    module,
    event,
    ...(options?.companyId !== undefined ? { companyId: options.companyId } : {}),
    ...(options?.userId !== undefined ? { userId: options.userId } : {}),
    message,
    ...(options?.meta ? { meta: sanitizeMeta(options.meta) } : {}),
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

type LogOptions = {
  companyId?: number | null;
  userId?: number | null;
  meta?: Record<string, unknown>;
};

function dispatchLog(
  level: LogLevel,
  arg1: string,
  arg2?: string | Record<string, unknown>,
  arg3?: string,
  arg4?: LogOptions
): void {
  if (typeof arg2 === 'string' && typeof arg3 === 'string') {
    logServerEvent(level, arg1, arg2, arg3, arg4);
    return;
  }
  const meta =
    arg2 && typeof arg2 === 'object' ? (arg2 as Record<string, unknown>) : undefined;
  logServerEvent(level, 'server', level, arg1, meta ? { meta } : undefined);
}

export const logger = {
  info(
    arg1: string,
    arg2?: string | Record<string, unknown>,
    arg3?: string,
    arg4?: LogOptions
  ) {
    dispatchLog('info', arg1, arg2, arg3, arg4);
  },
  warn(
    arg1: string,
    arg2?: string | Record<string, unknown>,
    arg3?: string,
    arg4?: LogOptions
  ) {
    dispatchLog('warn', arg1, arg2, arg3, arg4);
  },
  error(
    arg1: string,
    arg2?: string | Record<string, unknown>,
    arg3?: string,
    arg4?: LogOptions
  ) {
    dispatchLog('error', arg1, arg2, arg3, arg4);
  },
};
