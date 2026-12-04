import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface StructuredApiError {
  code: string;
  message: string;
  detail?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function ensureCorrelationId(res: Response): string {
  const existing = res.locals?.correlationId;
  if (typeof existing === 'string' && existing) {
    return existing;
  }
  const generated = `req_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  if (res.locals) {
    res.locals.correlationId = generated;
  }
  if (!res.headersSent) {
    res.setHeader('X-Correlation-Id', generated);
  }
  return generated;
}

/**
 * Emits a standardized structured JSON response while preserving top-level legacy keys
 * so both structured `{ success, data }` consumers and existing UI callers work seamlessly.
 */
export function sendApiSuccess<T extends Record<string, unknown>>(
  res: Response,
  payload: T,
  options: { message?: string; status?: number } = {}
): Response {
  const status = options.status ?? 200;
  const correlationId = ensureCorrelationId(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json({
    success: true,
    ok: true,
    correlationId,
    ...(options.message ? { message: options.message } : {}),
    data: payload,
    ...(isPlainObject(payload) ? payload : {}),
  });
}

/**
 * Emits a guaranteed structured JSON error response:
 * { success: false, ok: false, code, message, correlationId, error: { code, message }, ...extra }
 */
export function sendApiError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>
): Response {
  const correlationId = ensureCorrelationId(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json({
    ...(extra || {}),
    success: false,
    ok: false,
    code,
    message,
    correlationId,
    error: {
      code,
      message,
    },
  });
}

/**
 * Normalizes every `/api/*` response so even direct `res.status(4xx/5xx).json({ error: '...' })`
 * calls produce a valid JSON payload with structured `success`, `code`, `correlationId`, and `error` fields
 * without breaking any legacy keys on 2xx responses.
 */
export function apiJsonEnvelopeMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.path.startsWith('/api')) {
    next();
    return;
  }

  const incomingHeader = req.headers['x-correlation-id'];
  const sanitizedIncoming =
    typeof incomingHeader === 'string' && /^[a-zA-Z0-9._-]{4,64}$/.test(incomingHeader.trim())
      ? incomingHeader.trim()
      : '';
  const correlationId =
    sanitizedIncoming || `req_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  res.locals.correlationId = correlationId;

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Correlation-Id', correlationId);

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown): Response => {
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      const obj = body as Record<string, unknown>;
      const isErrorStatus = res.statusCode >= 400;

      // Already normalized via sendApiSuccess / sendApiError
      if (typeof obj.success === 'boolean') {
        if (!obj.correlationId) {
          obj.correlationId = correlationId;
        }
        return originalJson(obj);
      }

      if (isErrorStatus) {
        const rawErr = obj.error;
        const msg =
          typeof rawErr === 'string'
            ? rawErr
            : isPlainObject(rawErr) && typeof rawErr.message === 'string'
              ? rawErr.message
              : typeof obj.message === 'string'
                ? obj.message
                : `Request failed with HTTP ${res.statusCode}`;
        const code =
          typeof obj.code === 'string'
            ? obj.code
            : isPlainObject(rawErr) && typeof rawErr.code === 'string'
              ? rawErr.code
              : res.statusCode === 401
                ? 'UNAUTHORIZED'
                : res.statusCode === 403
                  ? 'FORBIDDEN'
                  : res.statusCode === 404
                    ? 'NOT_FOUND'
                    : res.statusCode === 409
                      ? 'CONFLICT'
                      : res.statusCode === 429
                        ? 'RATE_LIMITED'
                        : res.statusCode === 503
                          ? 'SERVICE_UNAVAILABLE'
                          : res.statusCode >= 500
                            ? 'INTERNAL_SERVER_ERROR'
                            : 'BAD_REQUEST';

        const rest: Record<string, unknown> = { ...obj };
        delete rest.error;
        return originalJson({
          ...rest,
          success: false,
          ok: typeof obj.ok === 'boolean' ? obj.ok : false,
          code,
          message: typeof obj.message === 'string' ? obj.message : msg,
          correlationId,
          error: {
            code,
            message: msg,
          },
        });
      }

      return originalJson({
        success: true,
        ok: typeof obj.ok === 'boolean' ? obj.ok : true,
        correlationId,
        data: obj,
        ...obj,
      });
    }

    return originalJson({
      success: res.statusCode < 400,
      ok: res.statusCode < 400,
      correlationId,
      data: body,
    });
  }) as Response['json'];

  next();
}

export function apiNotFoundHandler(req: Request, res: Response): void {
  sendApiError(
    res,
    404,
    'API_ROUTE_NOT_FOUND',
    `API endpoint ${req.method} ${req.originalUrl || req.url} was not found.`
  );
}

export function apiGlobalErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const rawStatus =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (err instanceof SyntaxError && rawStatus === 400 && 'body' in err) {
    sendApiError(res, 400, 'INVALID_JSON_BODY', 'Malformed JSON request payload.');
    return;
  }

  const message =
    err instanceof Error && err.message
      ? err.message
      : 'An unexpected internal server error occurred.';
  const status =
    Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600
      ? rawStatus
      : 500;

  if (req.path.startsWith('/api')) {
    sendApiError(
      res,
      status,
      status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST',
      status >= 500 ? 'An internal server error occurred while processing this request.' : message
    );
    return;
  }

  next(err);
}
