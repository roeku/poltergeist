import { redact, redactString } from './redact.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Structured log line to stderr. Never writes to stdout. */
export function log(level: LogLevel, msg: string, extra?: { tool?: string } & Record<string, unknown>): void {
  const line = {
    t: new Date().toISOString(),
    level,
    msg: redactString(msg),
    ...(extra ? (redact(extra) as Record<string, unknown>) : {}),
  };
  process.stderr.write(JSON.stringify(line) + '\n');
}
