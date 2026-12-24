const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|apikey|api_key|authorization|database_url|connectionstring|credential)/i;

function sanitizeString(value: string): string {
  return value.replace(
    /((?:postgres|postgresql|redis|rediss|https?):\/\/[^:\s/]+:)[^@\s]+(@)/gi,
    '$1[REDACTED]$2'
  );
}

function sanitizeValue(key: string, value: unknown, depth = 0): unknown {
  if (depth > 5) return '[MAX_DEPTH]';
  if (SENSITIVE_KEY_PATTERN.test(key)) return '[REDACTED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeString(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(key, item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeValue(k, v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export function createLogger(component: string) {
  function emit(level: LogLevel, message: string, meta?: Record<string, unknown>) {
    if (process.env.LOG_SILENT === 'true' && level !== 'error') {
      return;
    }
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      component,
      message: sanitizeString(message),
      ...(meta ? (sanitizeValue('meta', meta) as Record<string, unknown>) : {}),
    };
    const line = JSON.stringify(entry);
    if (level === 'error' || level === 'warn') {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  }

  return {
    debug: (msg: string, meta?: Record<string, unknown>) => emit('debug', msg, meta),
    info: (msg: string, meta?: Record<string, unknown>) => emit('info', msg, meta),
    warn: (msg: string, meta?: Record<string, unknown>) => emit('warn', msg, meta),
    error: (msg: string, meta?: Record<string, unknown>) => emit('error', msg, meta),
  };
}
