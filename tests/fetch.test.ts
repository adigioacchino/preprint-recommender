import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HttpError,
  fetchWithRetry,
  isRetryableStatus,
  parseRetryAfterMs,
} from "../src/utils/fetch.js";

describe("fetch utility", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("isRetryableStatus", () => {
    it.each([408, 429, 500, 502, 503, 504])(
      "returns true for transient status %i",
      (status) => {
        expect(isRetryableStatus(status)).toBe(true);
      }
    );

    it.each([200, 400, 401, 403, 404])(
      "returns false for non-retryable status %i",
      (status) => {
        expect(isRetryableStatus(status)).toBe(false);
      }
    );
  });

  describe("parseRetryAfterMs", () => {
    it("parses integer seconds", () => {
      expect(parseRetryAfterMs("5")).toBe(5000);
      expect(parseRetryAfterMs(" 0 ")).toBe(0);
    });

    it("parses HTTP date strings", () => {
      vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-10T00:00:00Z"));
      expect(parseRetryAfterMs("Sat, 10 Jan 2026 00:00:12 GMT")).toBe(12_000);
      expect(parseRetryAfterMs("Sat, 10 Jan 2026 00:00:00 GMT")).toBe(0);
    });

    it("returns null for null or invalid values", () => {
      expect(parseRetryAfterMs(null)).toBeNull();
      expect(parseRetryAfterMs("not-a-date")).toBeNull();
    });
  });

  describe("fetchWithRetry", () => {
    it("returns response on HTTP 200 without retrying", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response("ok", { status: 200 }));

      const res = await fetchWithRetry("https://example.com/ok", {
        baseDelayMs: 1,
      });

      expect(res.ok).toBe(true);
      expect(await res.text()).toBe("ok");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("retries on HTTP 503 and resolves when a subsequent attempt succeeds", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response("unavailable", {
            status: 503,
            statusText: "Service Unavailable",
          })
        )
        .mockResolvedValueOnce(new Response("recovered", { status: 200 }));

      const res = await fetchWithRetry("https://example.com/flaky", {
        baseDelayMs: 1,
      });

      expect(res.ok).toBe(true);
      expect(await res.text()).toBe("recovered");
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("retries on HTTP 429 honoring the Retry-After header", async () => {
      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response("rate limited", {
            status: 429,
            statusText: "Too Many Requests",
            headers: { "Retry-After": "0" },
          })
        )
        .mockResolvedValueOnce(new Response("ok", { status: 200 }));

      const res = await fetchWithRetry("https://example.com/limited", {
        baseDelayMs: 5000,
      });

      expect(res.ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(
        setTimeoutSpy.mock.calls.some(([, delay]) => delay === 0)
      ).toBe(true);
    });

    it("fails fast on non-retryable HTTP 404 with HttpError", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response("missing", { status: 404, statusText: "Not Found" })
        );

      await expect(
        fetchWithRetry("https://example.com/missing", { baseDelayMs: 1 })
      ).rejects.toMatchObject({
        name: "HttpError",
        status: 404,
        statusText: "Not Found",
        url: "https://example.com/missing",
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("throws HttpError after exhausting maxAttempts on persistent HTTP 500", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
        Promise.resolve(
          new Response("boom", {
            status: 500,
            statusText: "Internal Server Error",
          })
        )
      );

      await expect(
        fetchWithRetry("https://example.com/down", {
          maxAttempts: 3,
          baseDelayMs: 1,
        })
      ).rejects.toBeInstanceOf(HttpError);

      expect(fetchSpy).toHaveBeenCalledTimes(3);
    });

    it("retries on network errors and succeeds on recovery", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new TypeError("network down"))
        .mockResolvedValueOnce(new Response("back", { status: 200 }));

      const res = await fetchWithRetry("https://example.com/net", {
        baseDelayMs: 1,
      });

      expect(res.ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("throws with cause after exhausting maxAttempts on network errors", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new TypeError("socket hang up"));

      await expect(
        fetchWithRetry("https://example.com/net-fail", {
          maxAttempts: 2,
          baseDelayMs: 1,
        })
      ).rejects.toThrow(/Failed to fetch .* after 2 attempt\(s\): socket hang up/);

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("aborts and retries on per-attempt timeout", async () => {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation((_url, init) => {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(init.signal?.reason ?? new Error("aborted"));
            });
          });
        });

      await expect(
        fetchWithRetry("https://example.com/slow", {
          maxAttempts: 2,
          baseDelayMs: 1,
          timeoutMs: 20,
        })
      ).rejects.toThrow(/timed out after 20ms/);

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });
});
