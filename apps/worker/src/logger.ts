// Pino JSON logs (CLAUDE.md §9). Each job log line carries its queue, job ID and source.
import pino from "pino";

export function createLogger(level: string) {
  return pino({ level, base: { service: "worker" } });
}

export type Logger = ReturnType<typeof createLogger>;
