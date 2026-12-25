# Design Docs

This folder provides concise, decision-oriented documentation for `preprint-recommender`.

> **Scope note:** `preprint-recommender` is the only repository in the project that contains application source code. Companion runner repositories (`preprint-recommender-runner` and `preprint-recommender-runner-private`) contain only scheduling workflow YAML, user configuration, and seed paper JSON files, so `design_docs/` lives solely in this repository.

## System Overview

`preprint-recommender` is a Node.js CLI tool and TypeScript library that runs a 4-stage pipeline to surface recent preprints relevant to a researcher's "seed papers":

1. **Fetch:** Pull recent papers from arXiv and/or bioRxiv for a configured date window (`offsetDays`, `lookBackDays`).
2. **Load Seeds:** Read reference paper JSON files (`title`, `abstract`) from a local folder.
3. **Embed:** Compute 3072-dimensional vector embeddings for preprints and seed papers using Google GenAI (`gemini-embedding-001`).
4. **Match & Report:** Derive a similarity threshold from the seed papers (90th percentile of pairwise cosine similarities), match preprints against their closest seed, and print a Markdown report to stdout.

In automated daily runs, caller repositories invoke [`.github/workflows/reusable-preprint-recommender.yml`](../.github/workflows/reusable-preprint-recommender.yml) at the floating `@v1` tag, which runs the CLI, captures stdout to `report.txt`, and optionally emails it via Gmail SMTP.

```mermaid
flowchart LR
    CFG["services/config-loader.ts"] --> CLI["cli.ts (4-stage pipeline)"]
    DATE["utils/date.ts"] --> CLI
    FETCH["utils/fetch.ts"] --> ARXIV["services/arxiv.ts"]
    FETCH --> BIORXIV["services/biorxiv.ts"]
    CLI --> ARXIV
    CLI --> BIORXIV
    CLI --> SEEDS["services/load-seed-papers.ts"]
    ARXIV --> EMB["services/embedder.ts"]
    BIORXIV --> EMB
    SEEDS --> EMB
    EMB --> SIM["services/similarity.ts"]
    SIM --> REPORT["Markdown Report (stdout)"]
    REPORT --> WF["reusable-preprint-recommender.yml (Email)"]
```

## Recommended Reading Order

Each file under `src/` has a strict 1-to-1 counterpart here, plus [`workflows.md`](./workflows.md) for GitHub Actions automation. Read from bottom-up (foundations → ingestion → ML/scoring → entrypoints → CI/automation):

| # | Design Doc | Source / File | Summary |
|---:|---|---|---|
| 1 | [`types.md`](./types.md) | [`src/types.ts`](../src/types.ts) | Shared domain interfaces (`PreprintPaper`, `SeedPaper`, `MatchingPaper`, `ConfigOptions`). |
| 2 | [`utils/date.md`](./utils/date.md) | [`src/utils/date.ts`](../src/utils/date.ts) | Local-time date window computation (`lookBackDays`, `offsetDays`). |
| 3 | [`utils/fetch.md`](./utils/fetch.md) | [`src/utils/fetch.ts`](../src/utils/fetch.ts) | Shared `fetchWithRetry` helper with timeouts, `response.ok` checks, and backoff. |
| 4 | [`services/config-loader.md`](./services/config-loader.md) | [`src/services/config-loader.ts`](../src/services/config-loader.ts) | JSON config file loading and CLI option merging. |
| 5 | [`services/load-seed-papers.md`](./services/load-seed-papers.md) | [`src/services/load-seed-papers.ts`](../src/services/load-seed-papers.ts) | Concurrent seed paper JSON loading and validation. |
| 6 | [`services/arxiv.md`](./services/arxiv.md) | [`src/services/arxiv.ts`](../src/services/arxiv.ts) | arXiv Atom XML fetcher, client-side date filter, and deduplication. |
| 7 | [`services/biorxiv.md`](./services/biorxiv.md) | [`src/services/biorxiv.ts`](../src/services/biorxiv.ts) | bioRxiv REST JSON fetcher, pagination loop, and deduplication. |
| 8 | [`services/embedder.md`](./services/embedder.md) | [`src/services/embedder.ts`](../src/services/embedder.ts) | Google GenAI embedding client and rate-limit retry logic. |
| 9 | [`services/similarity.md`](./services/similarity.md) | [`src/services/similarity.ts`](../src/services/similarity.ts) | Cosine similarity matching and 90th-percentile threshold heuristic. |
| 10 | [`cli.md`](./cli.md) | [`src/cli.ts`](../src/cli.ts) | Commander `run` CLI orchestrating the 4 stages and Markdown report. |
| 11 | [`services/index.md`](./services/index.md) | [`src/services/index.ts`](../src/services/index.ts) | Barrel re-exporting public service functions. |
| 12 | [`index.md`](./index.md) | [`src/index.ts`](../src/index.ts) | Package library entry point (`dist/index.js`). |
| 13 | [`workflows.md`](./workflows.md) | [`.github/workflows/`](../.github/workflows/) | Reusable daily recommendation workflow and CI test workflow. |

## Collaboration & Maintenance Guidelines

1. **Design first:** Before starting a non-trivial issue or change, review the relevant `design_docs/` file(s) and align on the intended design and trade-offs.
2. **Keep docs in sync with code:** Any branch or PR that changes behavior, exports, error handling, or architectural trade-offs updates the matching `design_docs/` file(s) in the same branch.
3. **Preserve 1-to-1 parity:** Every file under `src/` keeps a corresponding `.md` file at the mirrored path under `design_docs/`.
4. **Stay readable and decision-oriented:** Focus on *what* a module does, *why* choices were made, and *known limitations / open issues* — avoid paraphrasing code line by line.
5. **Drop resolved issues:** Only document active limitations and open issues — remove them once resolved rather than keeping a changelog in design docs.
