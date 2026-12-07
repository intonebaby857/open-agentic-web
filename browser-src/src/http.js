// HTTP helpers: fetch with retries + per-host throttling.
// Used for every external call so the agent stays inside free-tier limits
// (CoinGecko public ~10-30 calls/min, GeckoTerminal ~30 calls/min).
//
// BROWSER BUILD: `fetch` is native; no Node APIs are used here.
// Note: no `User-Agent` header is set — browsers treat it as a
// forbidden header, so it would be silently dropped anyway.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchJSON(url, { headers = {}, retries = 3, timeoutMs = 20000, label = url } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          ...headers,
        },
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`${label}: HTTP ${res.status}`);
        if (attempt < retries) {
          await sleep(2000 * (attempt + 1));
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) {
        // Any other HTTP error (e.g. 400/404) will not fix itself by
        // retrying, so fail fast instead of burning the retry budget.
        const err = new Error(`${label}: HTTP ${res.status}`);
        err.retryable = false;
        throw err;
      }
      return await res.json();
    } catch (e) {
      // Network failure (fetch TypeError — including a CORS block,
      // which surfaces as a TypeError in browsers) will not fix
      // itself by retrying: a CORS-blocked request fails identically
      // every time, so retrying only makes the visitor wait ~12s.
      // Only 429 / 5xx (marked retryable above) are retried.
      if (e.name === 'TypeError' || e.retryable === false) throw e;
      lastErr = e;
      if (attempt < retries) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr;
}

// Returns a function that enforces a minimum interval between calls.
export function createThrottler(minIntervalMs) {
  let last = 0;
  return async function throttle() {
    const now = Date.now();
    const wait = minIntervalMs - (now - last);
    if (wait > 0) await sleep(wait);
    last = Date.now();
  };
}
