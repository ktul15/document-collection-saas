export type LogEvent =
  | 'configuration.invalid'
  | 'database.pool_error'
  | 'http.completed'
  | 'http.aborted'
  | 'http.error'
  | 'security.login_failed'
  | 'api.started'
  | 'api.server_error'
  | 'worker.idle'
  | 'upload.cleanup_failed'
  | 'idempotency.cleanup_failed'
  | 'delivery.disabled'
  | 'delivery.started'
  | 'delivery.completed'
  | 'delivery.failed'
  | 'startup.failed'
  | 'shutdown.started'
  | 'shutdown.completed'
  | 'shutdown.failed'
  | 'shutdown.timeout';

interface LogFields {
  requestId?: string;
  code?: string;
  status?: number;
  durationMs?: number;
  fields?: readonly string[];
}

export type Logger = (
  level: 'info' | 'error',
  event: LogEvent,
  fields?: LogFields,
) => void;

export function createLogger(
  component: 'api' | 'worker',
  write: (message: string) => void = console.info,
): Logger {
  return (level, event, fields = {}) => {
    // Allowlist fields. Never serialize requests, URLs, headers, bodies, config or errors.
    write(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level,
        component,
        event,
        requestId: fields.requestId,
        code: fields.code,
        status: fields.status,
        durationMs: fields.durationMs,
        fields: fields.fields,
      }),
    );
  };
}
