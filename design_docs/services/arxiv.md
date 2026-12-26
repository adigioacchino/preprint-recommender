# arxiv.ts

Source: [`src/services/arxiv.ts`](../../src/services/arxiv.ts)

Fetches recent preprints from one or more arXiv categories using the arXiv Atom XML API and filters them to the configured date window.

## Overview & Functioning

1. **`fetchRecentPapersArxivArxivCategory`:** Computes `[startDay, endDay]` from [`getPreprintDateRange`](../utils/date.md), formats them in UTC via `formatArxivSubmittedDateUtc` (adding `+1` minute to `endDay` so `23:59:00–23:59:59.999` is not clipped by minute granularity), and queries
   `https://export.arxiv.org/api/query?search_query=cat:{category}+AND+submittedDate:[{startUtc}+TO+{endUtc}]&start=0&max_results={maxResults}&sortBy=submittedDate&sortOrder=descending` via [`fetchWithRetry`](../utils/fetch.md) (checking `response.ok`, timing out per attempt, and retrying transient errors).
2. Parses the Atom XML body using `fast-xml-parser` (`ignoreAttributes: false`, `attributeNamePrefix: ""`) and throws if `parsed.feed` is missing.
3. Returns `[]` safely when `parsed.feed.entry` is `undefined`/`null` (legitimate zero-result query); otherwise normalizes `parsed.feed.entry` and `entry.author` (including missing author) into arrays and emits `console.warn` if `entries.length >= maxResults` (possible truncation).
4. Strips newlines from `title` and `summary`, converts `published` to a `Date`, and sets `link` (and an extra `id` field) to `entry.id`.
5. Filters client-side against `[startDay, endDay]` using `paper.published >= startDay && paper.published <= endDay` (exact local-time/second-level refinement after the minute-resolution UTC server query), logging window dates in local `yyyy-mm-dd`.
6. **`fetchRecentPapersArxiv`:** Iterates through `categories` sequentially, waits 3 seconds (`setTimeout`) between categories to respect rate limits (no trailing sleep after the last category), optionally deduplicates by `paper.link`, and logs the total count.

## Key Exports

| Function | Parameters & Defaults | Returns | Error Behavior |
|---|---|---|---|
| `formatArxivSubmittedDateUtc` | `date: Date` | `string` (`YYYYMMDDHHmm` UTC) | Pure helper; no errors. |
| `fetchRecentPapersArxivArxivCategory` | `category: string`, `maxResults = 2000`, `lookBackDays = 1`, `offsetDays = 7`, `verbose = false` | `Promise<PreprintPaper[]>` | Throws `HttpError` / `Error` on HTTP, network, timeout, or invalid XML failures; warns if `entries.length >= maxResults`; returns `[]` only for legitimate empty feeds. |
| `fetchRecentPapersArxiv` | `categories: string[]`, `maxResults = 2000`, `lookBackDays = 1`, `offsetDays = 7`, `dropDuplicatePapers = true`, `verbose = false` | `Promise<PreprintPaper[]>` | Delegates per-category and propagates errors; returns concatenated (optionally deduplicated) array. |

## Main Design Choices & Trade-offs

- **Server-side `submittedDate` filtering + exact client-side refinement:** Avoids downloading `offsetDays + lookBackDays` (~8 days) of entries just to discard ~85–90%, preventing silent truncation in busy categories (`cs.LG`, `cs.AI`) and reducing payload size/503 flakiness. The `+1` minute upper pad combined with `>= startDay && <= endDay` client filtering avoids minute-granularity boundary clipping.
- **Sequential requests with 3s delay:** Follows arXiv API etiquette to reduce 429/rate-limit errors across multiple categories.
- **Link-based deduplication:** Cross-listed papers appear in multiple categories; deduplicating by `paper.link` avoids duplicate embeddings and duplicate report items.
- **`fast-xml-parser` single-vs-array normalization:** Necessary because XML-to-JSON conversion collapses single-element lists into plain objects.

## Dependencies & Callers

- **Dependencies:** `fast-xml-parser`, `PreprintPaper` ([`src/types.ts`](../../src/types.ts)), `getPreprintDateRange` ([`src/utils/date.ts`](../../src/utils/date.ts)), `fetchWithRetry` ([`src/utils/fetch.ts`](../../src/utils/fetch.ts)).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts) (multi-category wrapper only), tested by [`tests/arxiv.unit.test.ts`](../../tests/arxiv.unit.test.ts) and [`tests/arxiv.integration.test.ts`](../../tests/arxiv.integration.test.ts).

## Known Limitations & Relevant Issues

- **Issue #2 (untyped response):** Parsed Atom XML objects are still untyped (`any`).
- **Naming & shape quirks:** Exported function name repeats `Arxiv` (`fetchRecentPapersArxivArxivCategory`); mapped objects include an `id` property not declared on `PreprintPaper`.
