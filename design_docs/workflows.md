# workflows.md

Sources:
- [`.github/workflows/reusable-preprint-recommender.yml`](../.github/workflows/reusable-preprint-recommender.yml)
- [`.github/workflows/tests.yml`](../.github/workflows/tests.yml)

GitHub Actions automation covering scheduled recommendation runs (via a reusable workflow) and push-triggered test execution.

## Overview & Functioning

### Reusable Recommendation Workflow (`reusable-preprint-recommender.yml`)
Triggered via `workflow_call` from caller repositories (`preprint-recommender-runner` and `preprint-recommender-runner-private`), typically pinned to the floating `@v1` tag as documented in [`README.md`](../README.md):

1. **Two-repository checkout:** Checks out the caller repository into `caller-repo/` (user's `preprint-recommender-config.json` and `seed_papers/`) and `adigioacchino/preprint-recommender` into `preprint-recommender/`.
2. **Build:** Sets up Node.js 24, runs `npm install` and `npm run build` in `preprint-recommender/`.
3. **Execute CLI:** Runs inside `caller-repo/` with `GENAI_API_KEY` injected and `set -o pipefail`:
   ```bash
   npx ../preprint-recommender run -c preprint-recommender-config.json 2>&1 | tee ${{ github.workspace }}/report.txt
   ```
4. **Conditional email delivery:** Checks whether both `EMAIL_USERNAME` and `EMAIL_PASSWORD` are set. If absent, logs a warning and skips sending. If present, sends `report.txt` via `dawidd6/action-send-mail@v7` (`smtp.gmail.com:465`, `secure: true`, `convert_markdown: true`).

### Test Workflow (`tests.yml`)
Triggered on every `push`:
1. Checks out the repository and sets up Node.js 24.
2. Runs `npm install` and `npm test` (`vitest run --project unit` — offline, deterministic unit tests only, zero network calls or API quota usage).

## Key Inputs & Secrets

| Workflow | Trigger | Secrets | Required |
|---|---|---|---|
| `reusable-preprint-recommender.yml` | `workflow_call` | `GENAI_API_KEY` | Yes |
| `reusable-preprint-recommender.yml` | `workflow_call` | `EMAIL_USERNAME` | No |
| `reusable-preprint-recommender.yml` | `workflow_call` | `EMAIL_PASSWORD` | No |
| `tests.yml` | `push` | None passed | — |

## Main Design Choices & Trade-offs

- **Floating major tag (`@v1`) + immutable release tags (`vX.Y.Z`):** Callers automatically receive bug fixes and non-breaking improvements without editing their workflow YAML.
- **`set -o pipefail` with `tee`:** Ensures a non-zero exit from the CLI fails the job instead of being masked by `tee`, while capturing the full Markdown output into `report.txt` for email conversion.
- **Email secrets optional:** Allows users to run scheduled recommendations and read logs directly without configuring SMTP credentials.
- **Stderr redirected into `report.txt` (`2>&1`):** Simple capture strategy, but mixes warnings, progress bars, and `console.error` output into the emailed report.

## Dependencies & Callers

- **Callers:** `preprint-recommender-runner/.github/workflows/scheduled-run.yml`, `preprint-recommender-runner-private/.github/workflows/scheduled-run.yml`.
- **External actions:** `actions/checkout@v6`, `actions/setup-node@v4`, `dawidd6/action-send-mail@v7`.
- **Runtime target:** `npx ../preprint-recommender run` ([`src/cli.ts`](../src/cli.ts)) and `npm test` ([`package.json`](../package.json)).

## Known Limitations & Relevant Issues

- **Issue #1 (silent fetch failures):** Because fetch errors currently return `[]` and the CLI exits `0`, `pipefail` does not catch API failures and the workflow still sends an empty report email.
- **Issue #6 (fixed sender/recipient):** Both `to` and `from` are hardcoded to `EMAIL_USERNAME`, preventing the sender address from differing from the recipient.
- **Checkout ref:** The reusable workflow checks out `adigioacchino/preprint-recommender` without pinning `ref`, so it runs the default branch (`main`) rather than the exact tag referenced by `uses: ...@v1`.
- **Integration tests separated from CI:** Live tests (`tests/*.integration.test.ts`) run only via `npm run test:integration` so CI stays deterministic and avoids consuming Google GenAI quota; `embedder.integration.test.ts` also auto-mocks when `GENAI_API_KEY` is absent.
