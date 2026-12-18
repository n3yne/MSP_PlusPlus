"use strict";

// fetch() with a time limit, so a provider that never answers doesn't leave the
// Suggest/Summarize buttons spinning forever.
// createFetchWithTimeout(api) uses api.fetch (app 0.9.0+: Chromium's network
// stack, so the Windows proxy and certificate store apply) when the app has it,
// and Node's fetch on older apps.
function createFetchWithTimeout(api) {
  return async function fetchWithTimeout(url, options, timeoutMs, label) {
    const init = Object.assign({}, options, { signal: AbortSignal.timeout(timeoutMs) });
    try {
      return await (api && typeof api.fetch === "function" ? api.fetch(url, init) : fetch(url, init));
    } catch (err) {
      if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
        throw new Error(`${label} did not respond within ${Math.round(timeoutMs / 1000)} seconds`, { cause: err });
      }
      throw err;
    }
  };
}

module.exports = { createFetchWithTimeout };
