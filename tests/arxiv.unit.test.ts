import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchRecentPapersArxiv,
  fetchRecentPapersArxivArxivCategory,
  formatArxivSubmittedDateUtc,
} from "../src/services/arxiv.js";
import { getPreprintDateRange } from "../src/utils/date.js";
import { HttpError } from "../src/utils/fetch.js";

function buildAtomFeed(entriesXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>ArXiv Query</title>
  ${entriesXml}
</feed>`;
}

function getWindowDates() {
  const [startDay, endDay] = getPreprintDateRange(1, 7);
  const inRange = new Date(
    Math.floor((startDay.getTime() + endDay.getTime()) / 2)
  );
  const outOfRange = new Date(startDay.getTime() - 24 * 60 * 60 * 1000);
  return { inRangeIso: inRange.toISOString(), outOfRangeIso: outOfRange.toISOString() };
}

describe("Arxiv Fetcher (unit)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("parses multi-entry Atom XML and filters to the date window", async () => {
    const { inRangeIso, outOfRangeIso } = getWindowDates();
    const xml = buildAtomFeed(`
      <entry>
        <id>http://arxiv.org/abs/2601.00001v1</id>
        <published>${inRangeIso}</published>
        <title>In Range\nPaper</title>
        <summary>Abstract line 1\nline 2</summary>
        <author><name>Alice Smith</name></author>
        <author><name>Bob Jones</name></author>
      </entry>
      <entry>
        <id>http://arxiv.org/abs/2512.00002v1</id>
        <published>${outOfRangeIso}</published>
        <title>Old Paper</title>
        <summary>Too old</summary>
        <author><name>Carol</name></author>
      </entry>
    `);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(xml, { status: 200 }));

    const [startDay, endDay] = getPreprintDateRange(1, 7);
    const expectedStart = formatArxivSubmittedDateUtc(startDay);
    const expectedEnd = formatArxivSubmittedDateUtc(
      new Date(endDay.getTime() + 60_000)
    );

    const papers = await fetchRecentPapersArxivArxivCategory("cs.AI", 10, 1, 7);
    expect(fetchSpy).toHaveBeenCalledWith(
      `https://export.arxiv.org/api/query?search_query=cat:cs.AI+AND+submittedDate:[${expectedStart}+TO+${expectedEnd}]&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending`,
      expect.any(Object)
    );
    expect(papers).toHaveLength(1);
    expect(papers[0].title).toBe("In Range Paper");
    expect(papers[0].abstract).toBe("Abstract line 1 line 2");
    expect(papers[0].authors).toEqual(["Alice Smith", "Bob Jones"]);
    expect(papers[0].link).toBe("http://arxiv.org/abs/2601.00001v1");
  });

  it("handles a single entry with a single author object", async () => {
    const { inRangeIso } = getWindowDates();
    const xml = buildAtomFeed(`
      <entry>
        <id>http://arxiv.org/abs/2601.00003v1</id>
        <published>${inRangeIso}</published>
        <title>Solo Paper</title>
        <summary>Solo abstract</summary>
        <author><name>Solo Author</name></author>
      </entry>
    `);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(xml, { status: 200 })
    );

    const papers = await fetchRecentPapersArxivArxivCategory("cs.LG", 10, 1, 7);
    expect(papers).toHaveLength(1);
    expect(papers[0].authors).toEqual(["Solo Author"]);
  });

  it("safely returns empty array when feed has no entries", async () => {
    const xml = buildAtomFeed("");
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(xml, { status: 200 })
    );

    const papers = await fetchRecentPapersArxivArxivCategory("q-bio", 10, 1, 7);
    expect(papers).toEqual([]);
  });

  it("throws HttpError immediately on HTTP 404 without retrying", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("Not Found", { status: 404, statusText: "Not Found" })
      );

    await expect(
      fetchRecentPapersArxivArxivCategory("cs.AI", 10, 1, 7)
    ).rejects.toBeInstanceOf(HttpError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("recovers from a transient HTTP 503", async () => {
    vi.useFakeTimers();
    const { inRangeIso } = getWindowDates();
    const xml = buildAtomFeed(`
      <entry>
        <id>http://arxiv.org/abs/2601.00004v1</id>
        <published>${inRangeIso}</published>
        <title>Recovered</title>
        <summary>Summary</summary>
        <author><name>Alice</name></author>
      </entry>
    `);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("Unavailable", {
          status: 503,
          statusText: "Service Unavailable",
        })
      )
      .mockResolvedValueOnce(new Response(xml, { status: 200 }));

    const promise = fetchRecentPapersArxivArxivCategory("cs.AI", 10, 1, 7);
    await vi.runAllTimersAsync();
    const papers = await promise;

    expect(papers).toHaveLength(1);
    expect(papers[0].title).toBe("Recovered");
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

    const promise = fetchRecentPapersArxivArxivCategory("cs.AI", 10, 1, 7);
    const assertion = expect(promise).rejects.toBeInstanceOf(HttpError);
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("throws on malformed XML missing feed element", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("<error>bad</error>", { status: 200 })
    );

    await expect(
      fetchRecentPapersArxivArxivCategory("cs.AI", 10, 1, 7)
    ).rejects.toThrow(/missing feed element/);
  });

  it("deduplicates cross-listed papers across categories", async () => {
    vi.useFakeTimers();
    const { inRangeIso } = getWindowDates();
    const xml = buildAtomFeed(`
      <entry>
        <id>http://arxiv.org/abs/2601.00005v1</id>
        <published>${inRangeIso}</published>
        <title>Cross Listed</title>
        <summary>Summary</summary>
        <author><name>Alice</name></author>
      </entry>
    `);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(xml, { status: 200 }))
      .mockResolvedValueOnce(new Response(xml, { status: 200 }));

    const promise = fetchRecentPapersArxiv(
      ["cs.AI", "cs.LG"],
      10,
      1,
      7,
      true
    );
    await vi.runAllTimersAsync();
    const papers = await promise;

    expect(papers).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("propagates errors when any category fails", async () => {
    vi.useFakeTimers();
    const xml = buildAtomFeed("");
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(xml, { status: 200 }))
      .mockResolvedValueOnce(
        new Response("Bad Request", { status: 400, statusText: "Bad Request" })
      );

    const promise = fetchRecentPapersArxiv(["cs.AI", "cs.LG"], 10, 1, 7, true);
    const assertion = expect(promise).rejects.toBeInstanceOf(HttpError);
    await vi.runAllTimersAsync();
    await assertion;
  });

  it("formats UTC timestamps as YYYYMMDDHHmm for arXiv submittedDate queries", () => {
    expect(
      formatArxivSubmittedDateUtc(new Date("2026-01-05T03:07:59.999Z"))
    ).toBe("202601050307");
    expect(
      formatArxivSubmittedDateUtc(new Date("2025-12-31T23:59:59.999Z"))
    ).toBe("202512312359");
  });

  it("includes papers published at the exact startDay boundary", async () => {
    const [startDay] = getPreprintDateRange(1, 7);
    const xml = buildAtomFeed(`
      <entry>
        <id>http://arxiv.org/abs/2601.00010v1</id>
        <published>${startDay.toISOString()}</published>
        <title>Boundary Paper</title>
        <summary>Exact start timestamp</summary>
        <author><name>Alice</name></author>
      </entry>
    `);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(xml, { status: 200 })
    );

    const papers = await fetchRecentPapersArxivArxivCategory("cs.AI", 10, 1, 7);
    expect(papers).toHaveLength(1);
    expect(papers[0].title).toBe("Boundary Paper");
  });

  it("warns when returned entries reach maxResults (possible truncation)", async () => {
    const { inRangeIso } = getWindowDates();
    const xml = buildAtomFeed(`
      <entry>
        <id>http://arxiv.org/abs/2601.00011v1</id>
        <published>${inRangeIso}</published>
        <title>Paper One</title>
        <summary>Summary 1</summary>
        <author><name>Alice</name></author>
      </entry>
      <entry>
        <id>http://arxiv.org/abs/2601.00012v1</id>
        <published>${inRangeIso}</published>
        <title>Paper Two</title>
        <summary>Summary 2</summary>
        <author><name>Bob</name></author>
      </entry>
    `);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(xml, { status: 200 })
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const papers = await fetchRecentPapersArxivArxivCategory("cs.AI", 2, 1, 7);
    expect(papers).toHaveLength(2);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringMatching(/may be truncated/i)
    );
  });
});
