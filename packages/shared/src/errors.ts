export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'FEATURE_LOCKED'
  | 'FEATURE_READ_ONLY'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BUSINESS_RULE_VIOLATION'
  | 'INSUFFICIENT_STOCK'
  | 'PERIOD_CLOSED'
  | 'BEFORE_BOOKS_START'
  | 'UNBALANCED_JOURNAL'
  | 'IDEMPOTENCY_CONFLICT'
  | 'RATE_LIMITED'
  | 'OFFLINE_SALE_REFUSED'
  | 'INTERNAL_ERROR';

export interface ErrorDetail {
  path?: string;
  message: string;
  [key: string]: unknown;
}

/** Base class for all expected application errors. Anything else is a 500. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status: number,
    public readonly details?: ErrorDetail[] | Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: ErrorDetail[]) {
    super('VALIDATION_ERROR', message, 422, details);
  }
}
export class UnauthenticatedError extends AppError {
  constructor(message = 'Authentication required') {
    super('UNAUTHENTICATED', message, 401);
  }
}
export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action', details?: Record<string, unknown>) {
    super('FORBIDDEN', message, 403, details);
  }
}
export class FeatureLockedError extends AppError {
  constructor(feature: string, readOnly = false) {
    super(
      readOnly ? 'FEATURE_READ_ONLY' : 'FEATURE_LOCKED',
      readOnly
        ? `Your subscription for "${feature}" is no longer active. Existing records remain available in read-only mode.`
        : `"${feature}" is not included in your current subscription.`,
      402,
      { feature },
    );
  }
}
export class NotFoundError extends AppError {
  constructor(resource: string) {
    super('NOT_FOUND', `${resource} not found`, 404);
  }
}
export class ConflictError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('CONFLICT', message, 409, details);
  }
}
export class BusinessRuleError extends AppError {
  constructor(message: string, details?: Record<string, unknown>, code: ErrorCode = 'BUSINESS_RULE_VIOLATION') {
    super(code, message, 422, details);
  }
}
export class InsufficientStockError extends AppError {
  constructor(details: { productId: string; productName?: string; available: string; requested: string }) {
    super(
      'INSUFFICIENT_STOCK',
      `Insufficient stock${details.productName ? ` for ${details.productName}` : ''}: ${details.available} available, ${details.requested} requested`,
      422,
      details,
    );
  }
}
