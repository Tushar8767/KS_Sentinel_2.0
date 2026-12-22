/**
 * KS Sentinel 2.0 — Authenticated API Client Helper
 * Phase 0 / SEC-AUTH-01
 * Phase 3 / P3-1: Shared client API base URL (`VITE_API_URL`) & credentials handling
 *
 * Wraps fetch with environment-aware URL resolution, session cookie credentials,
 * and triggers the registered unauthorized handler on HTTP 401.
 */

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === 'function' ? handler : null;
}

export function getApiBaseUrl(overrideBase) {
  const raw = overrideBase !== undefined
    ? overrideBase
    : (typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_API_URL : '');

  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\/+$/, '');
}

export function resolveApiUrl(url, overrideBase) {
  if (typeof url !== 'string') return url;
  if (/^https?:\/\//i.test(url)) return url;

  const base = getApiBaseUrl(overrideBase);
  if (!base) return url;

  return url.startsWith('/') ? `${base}${url}` : `${base}/${url}`;
}

export function resolveFetchCredentials(resolvedUrl, overrideBase) {
  const base = getApiBaseUrl(overrideBase);
  if (base) {
    if (typeof window !== 'undefined' && window.location) {
      try {
        const targetOrigin = new URL(resolvedUrl, window.location.origin).origin;
        return targetOrigin === window.location.origin ? 'same-origin' : 'include';
      } catch {
        return 'include';
      }
    }
    return 'include';
  }
  return 'same-origin';
}

export async function apiFetch(url, options = {}) {
  const {
    skipUnauthorizedHandler = false,
    apiBase,
    fetchImpl = fetch,
    ...fetchOptions
  } = options;

  const resolvedUrl = resolveApiUrl(url, apiBase);
  const credentials = fetchOptions.credentials || resolveFetchCredentials(resolvedUrl, apiBase);

  const response = await fetchImpl(resolvedUrl, {
    credentials,
    ...fetchOptions
  });

  if (response.status === 401 && !skipUnauthorizedHandler && unauthorizedHandler) {
    unauthorizedHandler();
  }

  return response;
}

/**
 * Safely parses JSON from an HTTP response without crashing on empty/HTML error payloads.
 */
export async function readJsonSafe(response, fallbackMessage = 'Request failed') {
  let data = null;

  if (typeof response?.text === 'function') {
    const rawText = await response.text();
    if (rawText && rawText.trim().length > 0) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }
  } else if (typeof response?.json === 'function') {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response?.ok) {
    const serverMessage = data && typeof data === 'object' ? (data.message || data.error) : null;
    const statusLabel = response?.status ? `HTTP ${response.status}` : 'network error';
    const err = new Error(serverMessage || `${fallbackMessage} (${statusLabel})`);
    err.status = response?.status || 0;
    err.data = data;
    throw err;
  }

  if (data === null) {
    const err = new Error('Gateway returned an invalid or empty JSON response.');
    err.status = response.status || 200;
    throw err;
  }

  return data;
}

/**
 * Tracks monotonic request tokens to drop stale/out-of-order async responses.
 */
export function createLatestRequestGuard() {
  let latestId = 0;
  return {
    next() {
      latestId += 1;
      return latestId;
    },
    isCurrent(id) {
      return id === latestId;
    },
    invalidate() {
      latestId += 1;
    }
  };
}
