# arxiv.ts

Source: [`src/services/arxiv.ts`](../../src/services/arxiv.ts)

Fetches recent preprints from one or more arXiv categories using the arXiv Atom XML API and filters them to the configured date window.

## Overview & Functioning

1. **`fetchRecentPapersArxivArxivCategory`:** Queries
   `http://export.arxiv.org/api/query?search_query=cat:{category}&start=0&max_results={maxResults}&sortBy=submittedDate&sortOrder=descending`.
2. Parses the Atom XML body using `fast-xml-parser` (`ignoreAttributes: false`, `attributeNamePrefix: ""`).
3. Normalizes `parsed.feed.entry` (and each entry's `author`) into arrays to handle single-result XML objects.
4. Strips newlines from `title` and `summary`, converts `published` to a `Date`, and sets `link` (and an extra `id` field) to `entry.id`.
5. Filters client-side against `[startDay, endDay]` from [`getPreprintDateRange`](../utils/date.md) using `paper.published > startDay && paper.published <= endDay`.
6. **`fetchRecentPapersArxiv`:** Iterates through `categories` sequentially, waits 3 seconds (`setTimeout`) after each category to respect rate limits, optionally deduplicates by `paper.link`, and logs the total count.

## Key Exports

| Function | Parameters & Defaults | Returns | Error Behavior |
|---|---|---|---|
| `fetchRecentPapersArxivArxivCategory` | `category: string`, `maxResults = 2000`, `lookBackDays = 1`, `offsetDays = 7`, `verbose = false` | `Promise<PreprintPaper[]>` | Catches all errors, logs via `console.error`, and returns `[]`. |
| `fetchRecentPapersArxiv` | `categories: string[]`, `maxResults = 2000`, `lookBackDays = 1`, `offsetDays = 7`, `dropDuplicatePapers = true`, `verbose = false` | `Promise<PreprintPaper[]>` | Delegates per-category; returns concatenated (optionally deduplicated) array. |

## Main Design Choices & Trade-offs

- **Sort by `submittedDate` descending + client-side filtering:** Avoids arXiv date-range query syntax quirks by pulling the newest `maxResults` entries and filtering locally against `getPreprintDateRange`. Trade-off: large categories may need a high `maxResults` (default `2000`) when `offsetDays` is large.
- **Sequential requests with 3s delay:** Follows arXiv API etiquette to reduce 429/rate-limit errors across multiple categories.
- **Link-based deduplication:** Cross-listed papers appear in multiple categories; deduplicating by `paper.link` avoids duplicate embeddings and duplicate report items.
- **`fast-xml-parser` single-vs-array normalization:** Necessary because XML-to-JSON conversion collapses single-element lists into plain objects.

## Dependencies & Callers

- **Dependencies:** `fast-xml-parser`, `PreprintPaper` ([`src/types.ts`](../../src/types.ts)), `getPreprintDateRange` ([`src/utils/date.ts`](../../src/utils/date.ts)).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts) (multi-category wrapper only), tested by [`tests/arxiv.test.ts`](../../tests/arxiv.test.ts).

## Known Limitations & Relevant Issues

- **Issue #1 (no HTTP check / silent failures):** Does not check `arxivResponse.ok`, and the outer `try/catch` swallows HTTP, network, and XML parse errors into `[]` — causing the CLI/workflow to proceed and send an empty email report.
- **Empty-result crash:** If `parsed.feed.entry` is `undefined` (0 entries returned), `[parsed.feed.entry]` produces `[undefined]`, throwing when accessing `entry.id`.
- **Issue #2 (untyped response):** Parsed Atom XML objects are untyped (`any`).
- **Plain `http://` endpoint:** Queries `http://export.arxiv.org/...` instead of `https://export.arxiv.org/...`.
- **UTC vs local verbose logging:** Verbose logging formats `startDay`/`endDay` with `.toISOString().split("T")[0]` (UTC), which can differ by a day from the local-time `Date` boundaries used for filtering.
- **Naming & shape quirks:** Exported function name repeats `Arxiv` (`fetchRecentPapersArxivArxivCategory`); mapped objects include an `id` property not declared on `PreprintPaper`.
- **Issue #5 (tests):** [`tests/arxiv.test.ts`](../../tests/arxiv.test.ts) checks `.getDate()` (breaks across month boundaries).
