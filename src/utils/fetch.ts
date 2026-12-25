const MAX_RETRY_AFTER_MS = 60_000;

/**
 * Error thrown when an HTTP request returns a non-OK status code.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly url: string;

  constructor(status: number, statusText: string, url: string) {
    super(
      `HTTP ${status}${statusText ? ` ${statusText}` : ""} while fetching ${url}`
    );
    this.name = "HttpError";
    this.status = status;
    this.statusText = statusText;
    this.url = url;
  }
}

/**
 * Options controlling retry and timeout behavior for {@link fetchWithRetry}.
 */
export interface FetchWithRetryOptions {
  /** Total number of attempts including the initial request (default: 3). */
  maxAttempts?: number;
  /** Base delay in milliseconds for exponential backoff (default: 2000). */
  baseDelayMs?: number;
  /** Per-attempt request timeout in milliseconds (default: 30000). */
  timeoutMs?: number;
  /** Whether to log retry warnings (default: false). */
  verbose?: boolean;
  /** Additional options forwarded to `fetch`. */
  fetchInit?: RequestInit;
}

/**
 * Returns true if the given HTTP status code represents a transient failure
 * that is safe to retry.
 */
export function isRetryableStatus(status: number): boolean {
  return (
    status === 408 || status === 429 || (status >= 500 && status <= 599)
  );
}

/**
 * Parses an HTTP `Retry-After` header (delay-seconds or HTTP-date) into
 * milliseconds. Returns `null` if absent or unparseable.
 */
export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Performs an HTTP `fetch` with per-attempt timeout, `response.ok` checking,
 * and exponential-backoff retries for transient failures (network errors,
 * timeouts, 408, 429, and 5xx responses). Respects `Retry-After` when present
 * (capped at 60 seconds).
 *
 * Throws {@link HttpError} for non-retryable HTTP errors or exhausted HTTP
 * retries, and throws an `Error` with `cause` for exhausted network/timeout
 * failures.
 */
export async function fetchWithRetry(
  url: string,
  options: FetchWithRetryOptions = {}
): Promise<Response> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = options.baseDelayMs ?? 2_000;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const verbose = options.verbose ?? false;
  const fetchInit = options.fetchInit;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeoutId =
      timeoutMs > 0
        ? setTimeout(() => {
            controller.abort(
              new Error(`Request timed out after ${timeoutMs}ms for ${url}`)
            );
          }, timeoutMs)
        : undefined;

    const signal =
      timeoutMs > 0
        ? fetchInit?.signal
          ? AbortSignal.any([fetchInit.signal, controller.signal])
          : controller.signal
        : fetchInit?.signal;

    let response: Response;
    try {
      response = await fetch(url, { ...fetchInit, signal });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (attempt === maxAttempts) {
        throw new Error(
          `Failed to fetch ${url} after ${maxAttempts} attempt(s): ${detail}`,
          { cause: error }
        );
      }
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      if (verbose) {
        console.warn(
          `Attempt ${attempt}/${maxAttempts} failed for ${url} (${detail}). Retrying in ${delayMs}ms...`
        );
      }
      await sleep(delayMs);
      continue;
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }

    if (response.ok) {
      return response;
    }

    await response.body?.cancel?.().catch(() => {});
    const httpError = new HttpError(
      response.status,
      response.statusText ?? "",
      url
    );
    if (!isRetryableStatus(response.status) || attempt === maxAttempts) {
      throw httpError;
    }

    const retryAfter = parseRetryAfterMs(
      response.headers?.get("retry-after") ?? null
    );
    const delayMs =
      retryAfter !== null
        ? Math.min(retryAfter, MAX_RETRY_AFTER_MS)
        : baseDelayMs * 2 ** (attempt - 1);
    if (verbose) {
      console.warn(
        `Attempt ${attempt}/${maxAttempts} failed with HTTP ${response.status} for ${url}. Retrying in ${delayMs}ms...`
      );
    }
    await sleep(delayMs);
  }

  throw new Error(`Failed to fetch ${url} after ${maxAttempts} attempt(s)`);
}
