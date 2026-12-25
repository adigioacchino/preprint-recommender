# fetch.ts

Source: [`src/utils/fetch.ts`](../../src/utils/fetch.ts)

Shared HTTP fetch wrapper providing `response.ok` validation, per-attempt timeouts, and exponential-backoff retries for transient failures.

## Overview & Functioning

`fetchWithRetry(url, options)` executes `fetch` up to `maxAttempts` times (default `3`):
1. Creates an `AbortController` timer for `timeoutMs` (default `30_000` ms), combined with any caller-supplied `fetchInit.signal` via `AbortSignal.any`.
2. Clears the timeout in `finally` regardless of outcome.
3. On network error or timeout: retries with exponential backoff (`baseDelayMs * 2^(attempt - 1)`, default base `2_000` ms) until `maxAttempts` is exhausted, then throws an `Error` preserving `{ cause: error }`.
4. On non-OK HTTP response: cancels the unread response body, constructs an [`HttpError`](#key-exports), and throws immediately for non-retryable statuses or on the final attempt. For retryable statuses (`408`, `429`, `5xx`), waits for `Retry-After` (capped at `60_000` ms) if present and parseable, otherwise uses exponential backoff.
5. On `response.ok`, returns the `Response` directly.

## Key Exports

| Symbol | Kind | Notes |
|---|---|---|
| `HttpError` | Class (`extends Error`) | Exposes `status`, `statusText`, and `url`. |
| `FetchWithRetryOptions` | Interface | `maxAttempts?`, `baseDelayMs?`, `timeoutMs?`, `verbose?`, `fetchInit?`. |
| `isRetryableStatus(status)` | Function | Returns `true` for `408`, `429`, and `500–599`. |
| `parseRetryAfterMs(headerValue)` | Function | Parses delay-seconds or HTTP-date into ms (`null` if invalid/absent). |
| `fetchWithRetry(url, options?)` | Async function | Returns `Promise<Response>`; throws `HttpError` or `Error` on failure. |

## Main Design Choices & Trade-offs

- **Fail loudly after bounded retries:** Solves Issue #1 by preventing silent empty runs while still absorbing transient arXiv/bioRxiv hiccups, rate limits, and timeouts.
- **Fail fast on non-retryable 4xx errors:** Avoids wasting time retrying malformed queries (`400`, `404`, etc.).
- **Respect `Retry-After` capped at 60s:** Honors server guidance on `429`/`503` without letting a misbehaving header stall a CI workflow indefinitely.
- **Cancel unread bodies on failed responses:** Releases sockets cleanly before retrying or throwing.

## Dependencies & Callers

- **Dependencies:** Node.js built-in `fetch`, `AbortController`, and `AbortSignal.any`.
- **Callers:** [`src/services/arxiv.ts`](../../src/services/arxiv.ts), [`src/services/biorxiv.ts`](../../src/services/biorxiv.ts), [`tests/fetch.test.ts`](../../tests/fetch.test.ts).

## Known Limitations & Relevant Issues

- Uses deterministic exponential backoff without jitter (acceptable because current fetchers run sequentially from a single client).
- Retryable errors only apply to the HTTP fetch step; callers are still responsible for validating parsed XML/JSON payloads.
