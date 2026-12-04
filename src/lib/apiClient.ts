export function extractApiErrorMessage(
  payload: unknown,
  fallback = 'Request failed.'
): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const record = payload as Record<string, unknown>;
  if (typeof record.error === 'string' && record.error.trim()) {
    return record.error.trim();
  }
  if (record.error && typeof record.error === 'object') {
    const errObj = record.error as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message.trim();
    }
  }
  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }
  return fallback;
}

function isLikelyHtmlPayload(text: string, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return true;
  const trimmed = text.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body')
  );
}

/**
 * Safely parses a fetch Response expected to contain JSON.
 * Checks Content-Type and prevents raw HTML error/SPA fallback pages from leaking into UI errors.
 */
export async function parseJsonApiResponse<T>(res: Response, url: string): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  const isHtml = isLikelyHtmlPayload(text, contentType);
  const declaresJson =
    contentType.toLowerCase().includes('application/json') ||
    contentType.toLowerCase().includes('+json');

  let parsed: Record<string, unknown> | null = null;
  let jsonError = false;
  if (text && !isHtml) {
    try {
      const candidate = JSON.parse(text) as unknown;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      } else {
        parsed = { data: candidate };
      }
    } catch {
      jsonError = true;
    }
  } else if (!text) {
    parsed = {};
  }

  if (!res.ok) {
    if (isHtml) {
      throw new Error(
        `The server returned an HTML page instead of JSON (HTTP ${res.status}) for ${url}.`
      );
    }
    const fallback = `Request failed with HTTP ${res.status} for ${url}.`;
    throw new Error(extractApiErrorMessage(parsed, fallback));
  }

  if (isHtml || jsonError || (text && !declaresJson && parsed === null)) {
    throw new Error(`Unexpected non-JSON response from ${url}`);
  }

  return (parsed || {}) as T;
}

export async function safeJsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error(
      `Network connection failed while reaching ${url}. Check your internet connection and try again.`
    );
  }
  return parseJsonApiResponse<T>(res, url);
}
