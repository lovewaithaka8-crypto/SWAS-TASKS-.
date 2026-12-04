import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from '../server/app';

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const rawUrl = req.url || '/';
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.searchParams.has('__swas_path')) {
      const subPath = (parsed.searchParams.get('__swas_path') || '').replace(/^\/+/, '');
      parsed.searchParams.delete('__swas_path');
      const qs = parsed.searchParams.toString();
      req.url = `/api${subPath ? `/${subPath}` : ''}${qs ? `?${qs}` : ''}`;
    } else if (!parsed.pathname.startsWith('/api')) {
      const normalizedPath = `/api${parsed.pathname.startsWith('/') ? '' : '/'}${parsed.pathname}`;
      req.url = `${normalizedPath}${parsed.search}`;
    }
  } catch {
    if (!rawUrl.startsWith('/api')) {
      req.url = rawUrl.startsWith('/') ? `/api${rawUrl}` : `/api/${rawUrl}`;
    }
  }

  try {
    app(req as never, res as never);
  } catch (err) {
    if (!res.headersSent) {
      const msg = err instanceof Error ? err.message : 'Unexpected backend error.';
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          success: false,
          ok: false,
          code: 'INTERNAL_SERVER_ERROR',
          message: msg,
          error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: msg,
          },
        })
      );
    }
  }
}
