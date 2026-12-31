import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler } from 'express';
import type { Logger } from '../runtime/logger.js';

const errors = {
  UPLOAD_INVALID: {
    status: 422,
    message: 'Send exactly one nonempty file part named file.',
  },
  UPLOAD_TYPE: {
    status: 415,
    message:
      'Use a matching PDF, JPEG or PNG filename, media type and signature.',
  },
  UPLOAD_TIMEOUT: {
    status: 408,
    message: 'Upload timed out. Refresh the request before retrying.',
  },
  UPLOAD_FAILED: {
    status: 503,
    message:
      'Upload could not be confirmed. Refresh request details before retrying.',
  },
  REQUEST_CONFLICT: {
    status: 409,
    message:
      'Request changed, is terminal or reached its revision limit. Refresh request details.',
  },
  IDEMPOTENCY_CONFLICT: {
    status: 409,
    message: 'Idempotency key was already used with different content.',
  },
  TEMPLATE_CONFLICT: {
    status: 409,
    message:
      'Template changed, is archived or reached its revision limit. Refresh template details.',
  },
  PASSWORD_RESET_INVALID: {
    status: 400,
    message: 'Password reset cannot be completed.',
  },
  INVITATION_INVALID: {
    status: 400,
    message: 'Invitation cannot be accepted.',
  },
  INVITATION_CONFLICT: {
    status: 409,
    message: 'Invitation conflicts with existing access or issuance.',
  },
  FORBIDDEN: { status: 403, message: 'This action is not permitted.' },
  LAST_OWNER_REQUIRED: {
    status: 409,
    message: 'The last owner must retain access.',
  },
  UNAUTHENTICATED: { status: 401, message: 'Sign in to continue.' },
  INVALID_CREDENTIALS: {
    status: 401,
    message: 'Email or password is incorrect.',
  },
  CSRF_INVALID: {
    status: 403,
    message: 'Refresh security credentials and try again.',
  },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, message: 'Use application/json.' },
  VALIDATION_ERROR: { status: 422, message: 'Input is invalid.' },
  EMAIL_ALREADY_REGISTERED: {
    status: 409,
    message: 'Email is already registered.',
  },
  RATE_LIMITED: {
    status: 429,
    message: 'Too many attempts. Try again later.',
  },
  BAD_JSON: { status: 400, message: 'Request body must be valid JSON.' },
  BODY_TOO_LARGE: { status: 413, message: 'Request body is too large.' },
  UNSUPPORTED_ENCODING: {
    status: 415,
    message: 'Request encoding is not supported.',
  },
  NOT_FOUND: { status: 404, message: 'Resource not found.' },
  SERVICE_UNAVAILABLE: { status: 503, message: 'Service is not ready.' },
  INTERNAL_ERROR: { status: 500, message: 'An unexpected error occurred.' },
} as const;

type ErrorCode = keyof typeof errors;
export class HttpError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly fields?: readonly string[],
  ) {
    super(code);
  }
}

function errorCode(error: unknown): ErrorCode {
  if (error instanceof HttpError) return error.code;
  if (typeof error === 'object' && error !== null && 'type' in error) {
    if (error.type === 'entity.parse.failed') return 'BAD_JSON';
    if (error.type === 'entity.too.large') return 'BODY_TOO_LARGE';
    if (
      error.type === 'encoding.unsupported' ||
      error.type === 'charset.unsupported'
    )
      return 'UNSUPPORTED_ENCODING';
  }
  return 'INTERNAL_ERROR';
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _request, response, _next) => {
    // Keep four arguments: Express uses function arity to identify error middleware.
    void _next;
    const code = errorCode(error);
    const detail = errors[code];
    const header = response.getHeader('X-Request-Id');
    const requestId = typeof header === 'string' ? header : randomUUID();
    logger('error', 'http.error', { code, requestId, status: detail.status });
    if (response.headersSent) {
      response.destroy();
      return;
    }
    response.setHeader('X-Request-Id', requestId);
    response.setHeader('Cache-Control', 'no-store');
    response.status(detail.status).json({
      error: {
        code,
        message: detail.message,
        requestId,
        ...(error instanceof HttpError && error.fields?.length
          ? { fields: error.fields }
          : {}),
      },
    });
  };
}
