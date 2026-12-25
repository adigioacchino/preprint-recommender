import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchRecentPapersBiorxiv,
  fetchRecentPapersBiorxivCategory,
} from "../src/services/biorxiv.js";
import { HttpError } from "../src/utils/fetch.js";

function makePaper(index: number) {
  return {
    title: `Paper ${index}`,
    abstract: `Abstract ${index}`,
    authors: "Alice Smith; Bob Jones",
    date: "2026-01-05",
    doi: `10.1101/2026.01.05.00000${index}`,
    version: "1",
  };
}

describe("Biorxiv Fetcher (unit)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("parses single-page JSON and normalizes spaces and hyphens in category", async () => {
    const body = {
      messages: [{ status: "ok", total: 1 }],
      collection: [makePaper(1)],
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200 }));

    const papers = await fetchRecentPapersBiorxivCategory(
      "cancer-biology",
      1,
      7
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toContain(
      "?category=cancer_biology"
    );
    expect(papers).toHaveLength(1);
    expect(papers[0].authors).toEqual(["Alice Smith", "Bob Jones"]);
    expect(papers[0].link).toBe(
      "https://www.biorxiv.org/content/10.1101/2026.01.05.000001v1"
    );
  });

  it("paginates across multiple pages using the fetched count as cursor", async () => {
    const page1 = {
      messages: [{ status: "ok", total: 2 }],
      collection: [makePaper(1)],
    };
    const page2 = {
      messages: [{ status: "ok", total: 2 }],
      collection: [makePaper(2)],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(page1), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(page2), { status: 200 })
      );

    const papers = await fetchRecentPapersBiorxivCategory(
      "bioinformatics",
      1,
      7
    );

    expect(papers).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[1][0])).toMatch(
      /\/1\?category=bioinformatics$/
    );
  });

  it("safely returns empty array on 'no posts found' status", async () => {
    const body = {
      messages: [{ status: "no posts found" }],
      collection: [],
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(body), { status: 200 })
    );

    const papers = await fetchRecentPapersBiorxivCategory(
      "bioinformatics",
      1,
      7
    );
    expect(papers).toEqual([]);
  });

  it("safely returns empty array when total is 0", async () => {
    const body = {
      messages: [{ status: "ok", total: 0 }],
      collection: [],
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(body), { status: 200 })
    );

    const papers = await fetchRecentPapersBiorxivCategory(
      "bioinformatics",
      1,
      7
    );
    expect(papers).toEqual([]);
  });

  it("exits pagination loop safely if a subsequent page returns empty collection", async () => {
    const page1 = {
      messages: [{ status: "ok", total: 5 }],
      collection: [makePaper(1)],
    };
    const page2 = {
      messages: [{ status: "ok", total: 5 }],
      collection: [],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(page1), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(page2), { status: 200 })
      );

    const papers = await fetchRecentPapersBiorxivCategory(
      "bioinformatics",
      1,
      7
    );

    expect(papers).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("throws HttpError immediately on HTTP 404 for initial request", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("Not Found", { status: 404, statusText: "Not Found" })
      );

    await expect(
      fetchRecentPapersBiorxivCategory("bioinformatics", 1, 7)
    ).rejects.toBeInstanceOf(HttpError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("throws HttpError on HTTP 404 during pagination", async () => {
    const page1 = {
      messages: [{ status: "ok", total: 2 }],
      collection: [makePaper(1)],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(page1), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response("Not Found", { status: 404, statusText: "Not Found" })
      );

    await expect(
      fetchRecentPapersBiorxivCategory("bioinformatics", 1, 7)
    ).rejects.toBeInstanceOf(HttpError);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("recovers from transient HTTP 503", async () => {
    vi.useFakeTimers();
    const body = {
      messages: [{ status: "ok", total: 1 }],
      collection: [makePaper(1)],
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("Unavailable", {
          status: 503,
          statusText: "Service Unavailable",
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(body), { status: 200 })
      );

    const promise = fetchRecentPapersBiorxivCategory("bioinformatics", 1, 7);
    await vi.runAllTimersAsync();
    const papers = await promise;

    expect(papers).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("throws HttpError after exhausting retries on persistent HTTP 500", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response("Error", {
          status: 500,
          statusText: "Internal Server Error",
        })
      )
    );

    const promise = fetchRecentPapersBiorxivCategory("bioinformatics", 1, 7);
    const assertion = expect(promise).rejects.toBeInstanceOf(HttpError);
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("throws on missing messages metadata or invalid collection", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({}), { status: 200 })
    );
    await expect(
      fetchRecentPapersBiorxivCategory("bioinformatics", 1, 7)
    ).rejects.toThrow(/missing messages metadata/);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          messages: [{ status: "ok", total: 1 }],
          collection: "invalid",
        }),
        { status: 200 }
      )
    );
    await expect(
      fetchRecentPapersBiorxivCategory("bioinformatics", 1, 7)
    ).rejects.toThrow(/invalid total or collection/);
  });

  it("deduplicates papers across categories and propagates failures", async () => {
    const shared = {
      messages: [{ status: "ok", total: 1 }],
      collection: [makePaper(1)],
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(shared), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(shared), { status: 200 })
      );

    const papers = await fetchRecentPapersBiorxiv(
      ["bioinformatics", "microbiology"],
      1,
      7,
      true
    );
    expect(papers).toHaveLength(1);

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(shared), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response("Bad Request", { status: 400, statusText: "Bad Request" })
      );

    await expect(
      fetchRecentPapersBiorxiv(["bioinformatics", "microbiology"], 1, 7, true)
    ).rejects.toBeInstanceOf(HttpError);
  });
});
