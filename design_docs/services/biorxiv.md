# biorxiv.ts

Source: [`src/services/biorxiv.ts`](../../src/services/biorxiv.ts)

Fetches recent preprints from one or more bioRxiv categories using the bioRxiv REST JSON API with pagination and deduplication.

## Overview & Functioning

1. **`fetchRecentPapersBiorxivCategory`:** Normalizes spaces and hyphens in `category` to underscores (`replace(/[\s-]/g, "_")`).
2. Obtains `[startDay, endDay]` from [`getPreprintDateRange`](../utils/date.md) and manually formats both as local `yyyy-mm-dd` strings (avoiding UTC day shifts from `toISOString()`).
3. Queries `https://api.biorxiv.org/details/biorxiv/{startDayStr}/{endDayStr}?category={category}` via [`fetchWithRetry`](../utils/fetch.md), validates `data.messages[0]`, and returns `[]` safely when `status === "no posts found"` or `total === 0`.
4. Validates `total` and `data.collection`, then maps each item via local helper `mapBiorxivItem` into `PreprintPaper` (`authors` split on `"; "`, `published = new Date(item.date)`, `link = https://www.biorxiv.org/content/{doi}v{version}`).
5. Paginates via `while (fetchedPapers.length < totalResults)` requesting `/{cursor}` (`fetchedPapers.length`) with [`fetchWithRetry`](../utils/fetch.md), validates `pagedData.collection`, and breaks cleanly if a page returns an empty array.
6. **`fetchRecentPapersBiorxiv`:** Loops sequentially over `categories`, optionally deduplicates by `paper.link`, and logs the total count.

## Key Exports

| Function | Parameters & Defaults | Returns | Error Behavior |
|---|---|---|---|
| `fetchRecentPapersBiorxivCategory` | `category: string`, `lookBackDays = 1`, `offsetDays = 7`, `verbose = false` | `Promise<PreprintPaper[]>` | Throws `HttpError` / `Error` on HTTP, network, timeout, or invalid JSON failures; returns `[]` only for `"no posts found"` / `total === 0`. |
| `fetchRecentPapersBiorxiv` | `categories: string[]`, `lookBackDays = 1`, `offsetDays = 7`, `dropDuplicatePapers = true`, `verbose = false` | `Promise<PreprintPaper[]>` | Delegates per-category and propagates errors; returns concatenated (optionally deduplicated) array. |

## Main Design Choices & Trade-offs

- **Category normalization:** Accepting spaces, hyphens, or underscores lets CLI/config users write natural names (e.g., `"cancer biology"` or `"cancer-biology"`) while matching bioRxiv's underscore format.
- **Manual local `yyyy-mm-dd` formatting:** Preserves the local calendar day returned by `getPreprintDateRange` instead of shifting dates via UTC `toISOString()`.
- **Server-side date filtering + pagination:** bioRxiv supports date bounds directly in the URL path, avoiding over-fetching; the pagination loop ensures categories with >100 papers in the window are completely fetched.
- **Link-based deduplication:** Removes duplicates when the same preprint matches multiple categories (keyed by `{doi}v{version}`).

## Dependencies & Callers

- **Dependencies:** `PreprintPaper` ([`src/types.ts`](../../src/types.ts)), `getPreprintDateRange` ([`src/utils/date.ts`](../../src/utils/date.ts)), `fetchWithRetry` ([`src/utils/fetch.ts`](../../src/utils/fetch.ts)).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts) (multi-category wrapper only), tested by [`tests/biorxiv.unit.test.ts`](../../tests/biorxiv.unit.test.ts) and [`tests/biorxiv.integration.test.ts`](../../tests/biorxiv.integration.test.ts).

## Known Limitations & Relevant Issues

- **Issue #2 (untyped JSON response):** Response metadata (`data`, `pagedData`) is still untyped outside the local `BiorxivApiItem` mapping helper.
- **No delay between pages or categories:** Rapid pagination/category loops have no pacing delay beyond retry backoff on transient errors.
- **Date parsing consistency:** `new Date(item.date)` parses `YYYY-MM-DD` as UTC midnight, whereas the request range was computed in local time.
