# date.ts

Source: [`src/utils/date.ts`](../../src/utils/date.ts)

Computes the `[startDay, endDay]` publication window used by both preprint fetchers and CLI logging.

## Overview & Functioning

`getPreprintDateRange(lookBackDays, offsetDays)` constructs two local-time `Date` instances relative to the current date:
- `startDay`: `(today - offsetDays - lookBackDays)` at `00:00:00.000` local time.
- `endDay`: `(today - offsetDays - 1)` at `23:59:59.999` local time.

For example, `getPreprintDateRange(1, 0)` returns the full day of yesterday; the default `(1, 7)` targets a single 24-hour window 8 days ago.

## Key Exports

| Function | Parameters | Returns | Error Behavior |
|---|---|---|---|
| `getPreprintDateRange` | `lookBackDays: number`, `offsetDays: number` | `[Date, Date]` (`[startDay, endDay]`) | Does not validate negative or non-integer inputs. |

## Main Design Choices & Trade-offs

- **Default 7-day offset (indexing lag):** Preprint servers take time to index newly uploaded papers, and once indexed their publication date reflects the original upload date rather than when they became queryable. A 7-day offset trades recency for completeness.
- **Centralized helper:** Shared across [`src/cli.ts`](../../src/cli.ts), [`src/services/arxiv.ts`](../../src/services/arxiv.ts), and [`src/services/biorxiv.ts`](../../src/services/biorxiv.ts) so both servers evaluate the same window.
- **Local-time boundaries (`setHours`):** Keeps date math simple and human-intuitive on a developer machine, while matching `Date.prototype.setDate` semantics.

## Dependencies & Callers

- **Dependencies:** None (built-in `Date` only).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), [`src/services/arxiv.ts`](../../src/services/arxiv.ts), [`src/services/biorxiv.ts`](../../src/services/biorxiv.ts), [`tests/date.test.ts`](../../tests/date.test.ts), [`tests/arxiv.integration.test.ts`](../../tests/arxiv.integration.test.ts), [`tests/biorxiv.integration.test.ts`](../../tests/biorxiv.integration.test.ts).

## Known Limitations & Relevant Issues

- **Timezone sensitivity:** Because `startDay`/`endDay` use local time, results can shift slightly between UTC runners (GitHub Actions) and local developer timezones. Downstream callers must also avoid mixing local formatting with UTC `toISOString()`.
- **Issue #5 fixed:** Integration tests in [`tests/arxiv.integration.test.ts`](../../tests/arxiv.integration.test.ts) and [`tests/biorxiv.integration.test.ts`](../../tests/biorxiv.integration.test.ts) now compare full timestamps / `YYYY-MM-DD` strings instead of `.getDate()`, working across month boundaries.
- **Inclusive/exclusive boundary:** `endDay` is `23:59:59.999` local time, and `getPreprintDateRange(lookBackDays, offsetDays)` excludes `today - offsetDays` itself (`- 1`).
