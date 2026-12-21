/**
 * KS Sentinel 2.0 — Authenticated API Client Helper
 * Phase 0 / SEC-AUTH-01
 *
 * Wraps fetch with `credentials: 'same-origin'` and triggers the registered
 * unauthorized handler whenever a protected API call returns HTTP 401.
 */

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === 'function' ? handler : null;
}

export async function apiFetch(url, options = {}) {
  const { skipUnauthorizedHandler = false, ...fetchOptions } = options;
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...fetchOptions
  });

  if (response.status === 401 && !skipUnauthorizedHandler && unauthorizedHandler) {
    unauthorizedHandler();
  }

  return response;
}
