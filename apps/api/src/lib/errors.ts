export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  badRequest: (message: string, details?: unknown) =>
    new AppError(400, 'validation_error', message, details),
  unauthorized: (message = 'Authentication required.') =>
    new AppError(401, 'unauthorized', message),
  forbidden: (message = 'You do not have access to this action.') =>
    new AppError(403, 'forbidden', message),
  notFound: (message = 'Record not found.') => new AppError(404, 'not_found', message),
  conflict: (message: string, details?: unknown) =>
    new AppError(409, 'conflict', message, details),
  tooManyRequests: (message = 'Too many requests. Please try again later.') =>
    new AppError(429, 'rate_limited', message),
  badGateway: (message: string, details?: unknown) =>
    new AppError(502, 'upstream_error', message, details),
  gatewayTimeout: (message = 'Upstream service timed out.') =>
    new AppError(504, 'upstream_timeout', message),
};
