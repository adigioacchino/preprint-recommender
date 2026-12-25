# config-loader.ts

Source: [`src/services/config-loader.ts`](../../src/services/config-loader.ts)

Loads optional JSON configuration from disk and merges it with command-line flags.

## Overview & Functioning

1. `loadConfigFile(configPath?)` resolves either the explicit path or `preprint-recommender-config.json` in `process.cwd()`. If the file does not exist or fails `JSON.parse`, it returns `{}` (logging a `console.warn` on parse failure).
2. `mergeConfig(fileConfig, cliOptions)` shallow-copies `fileConfig` and overrides individual keys only when the corresponding property on `cliOptions` is not `undefined`.
3. `getConfig(cliOptions)` orchestrates the two steps using `cliOptions.config` as the optional path.

## Key Exports

| Function | Parameters | Returns | Error Behavior |
|---|---|---|---|
| `loadConfigFile` | `configPath?: string` | `ConfigOptions` | Returns `{}` if file is missing or JSON is invalid (warns on parse error). |
| `mergeConfig` | `fileConfig: ConfigOptions`, `cliOptions: Record<string, unknown>` | `ConfigOptions` | No validation of field types or values. |
| `getConfig` | `cliOptions: Record<string, unknown>` | `ConfigOptions` | Delegates to `loadConfigFile` and `mergeConfig`. |

## Main Design Choices & Trade-offs

- **CLI overrides file config:** Allows scheduled workflows and local runs to store defaults in `preprint-recommender-config.json` while overriding specific values ad hoc from the command line.
- **Permissive fallback to `{}`:** Missing config files are normal when all options are supplied via CLI, so absence is not an error.
- **Synchronous `fs` calls:** Keeps config loading simple and deterministic during CLI startup where async I/O provides no benefit.

## Dependencies & Callers

- **Dependencies:** `node:fs`, `node:path`, `ConfigOptions` from [`src/types.ts`](../../src/types.ts).
- **Callers:** [`src/cli.ts`](../../src/cli.ts), [`tests/config-loader.test.ts`](../../tests/config-loader.test.ts). Not re-exported from [`src/services/index.ts`](../../src/services/index.ts).

## Known Limitations & Relevant Issues

- **CLI option-name mismatch:** In [`src/cli.ts`](../../src/cli.ts), Commander defines `-l --look-back` (`options.lookBack`) and `-o --offset` (`options.offset`), whereas `mergeConfig` looks for `cliOptions.lookBackDays` and `cliOptions.offsetDays`. As a result, passing `-l` or `-o` on the CLI does not override config file values.
- **Silent parse failure:** Returning `{}` on malformed JSON can mask typos in `preprint-recommender-config.json` instead of failing loudly.
- **Explicit missing config path:** If a user explicitly passes `-c missing.json`, it silently falls back to `{}` rather than throwing.
