# biorxiv.ts

Source: [`src/services/biorxiv.ts`](../../src/services/biorxiv.ts)

Fetches recent preprints from one or more bioRxiv categories using the bioRxiv REST JSON API with pagination and deduplication.

## Overview & Functioning

1. **`fetchRecentPapersBiorxivCategory`:** Normalizes spaces and hyphens in `category` to underscores (`replace(/[\s-]/g, "_")`).
2. Obtains `[startDay, endDay]` from [`getPreprintDateRange`](../utils/date.md) and manually formats both as local `yyyy-mm-dd` strings (avoiding UTC day shifts from `toISOString()`).
3. Queries `https://api.biorxiv.org/details/biorxiv/{startDayStr}/{endDayStr}?category={category}` and reads `totalResults = data.messages[0].total`.
4. Maps each item into `PreprintPaper` (`authors` split on `"; "`, `published = new Date(item.date)`, `link = https://www.biorxiv.org/content/{doi}v{version}`).
5. Paginates via `while (fetchedPapers.length < totalResults)` requesting `/{cursor}` (`fetchedPapers.length`) because bioRxiv returns at most 100 items per page.
6. **`fetchRecentPapersBiorxiv`:** Loops sequentially over `categories`, optionally deduplicates by `paper.link`, and logs the total count.

## Key Exports

| Function | Parameters & Defaults | Returns | Error Behavior |
|---|---|---|---|
| `fetchRecentPapersBiorxivCategory` | `category: string`, `lookBackDays = 1`, `offsetDays = 7`, `verbose = false` | `Promise<PreprintPaper[]>` | Catches all errors, logs via `console.error`, and returns `[]`. |
| `fetchRecentPapersBiorxiv` | `categories: string[]`, `lookBackDays = 1`, `offsetDays = 7`, `dropDuplicatePapers = true`, `verbose = false` | `Promise<PreprintPaper[]>` | Delegates per-category; returns concatenated (optionally deduplicated) array. |

## Main Design Choices & Trade-offs

- **Category normalization:** Accepting spaces, hyphens, or underscores lets CLI/config users write natural names (e.g., `"cancer biology"` or `"cancer-biology"`) while matching bioRxiv's underscore format.
- **Manual local `yyyy-mm-dd` formatting:** Preserves the local calendar day returned by `getPreprintDateRange` instead of shifting dates via UTC `toISOString()`.
- **Server-side date filtering + pagination:** bioRxiv supports date bounds directly in the URL path, avoiding over-fetching; the pagination loop ensures categories with >100 papers in the window are completely fetched.
- **Link-based deduplication:** Removes duplicates when the same preprint matches multiple categories (keyed by `{doi}v{version}`).

## Dependencies & Callers

- **Dependencies:** `PreprintPaper` ([`src/types.ts`](../../src/types.ts)), `getPreprintDateRange` ([`src/utils/date.ts`](../../src/utils/date.ts)), global `fetch`.
- **Callers:** [`src/cli.ts`](../../src/cli.ts), re-exported via [`src/services/index.ts`](../../src/services/index.ts) (multi-category wrapper only), tested by [`tests/biorxiv.test.ts`](../../tests/biorxiv.test.ts).

## Known Limitations & Relevant Issues

- **Issue #1 (no HTTP checks / silent failures):** Neither the initial `fetch` nor the paginated `fetch` checks `response.ok`, and the outer `try/catch` swallows all errors into `[]` — risking silent empty email reports.
- **Issue #2 (untyped JSON response):** `data`, `pagedData`, and `item` are untyped (`any`).
- **No delay between pages or categories:** Rapid pagination/category loops have no backoff or rate-limit pause.
- **Zero-result edge case & loop termination:** Relies on `data.messages[0].total` and `data.collection` existing; if a page returns fewer items than expected (e.g., empty page while `fetchedPapers.length < totalResults`), the `while` loop would spin indefinitely.
- **Date parsing consistency:** `new Date(item.date)` parses `YYYY-MM-DD` as UTC midnight, whereas the request range was computed in local time.
- **Issue #5 (tests):** [`tests/biorxiv.test.ts`](../../tests/biorxiv.test.ts) checks `.getDate()` (breaks across month boundaries).
