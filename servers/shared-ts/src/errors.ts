export const ERROR_CODES = [
  'INVALID_INPUT', 'INTERNAL_ERROR', 'TIMEOUT', 'CANCELLED', 'FILE_NOT_FOUND', 'UNSUPPORTED_MEDIA',
  'DEPENDENCY_MISSING', 'NO_SPEECH_DETECTED', 'MODEL_LOAD_FAILED', 'ANALYSIS_FAILED', 'INVALID_RANGE',
  'RENDER_FAILED', 'LIMIT_EXCEEDED', 'NOT_FOUND', 'NOT_APPROVED', 'APPROVAL_INVALID', 'STALE_APPROVAL',
  'INVALID_TRANSITION', 'PLATFORM_ERROR', 'RATE_LIMITED', 'AUTH_REQUIRED', 'AUTH_TIMEOUT', 'SERVER_UNAVAILABLE',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface StructuredError {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

export class ToolError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.details = details;
  }
}

export function errorEnvelope(error: StructuredError) {
  return { type: 'error' as const, error };
}
