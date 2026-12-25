# index.ts

Source: [`src/index.ts`](../src/index.ts)

Package library entry point (`package.json` `"main": "dist/index.js"`).

## Key Exports

- Types from [`./types.ts`](./types.md): `PreprintPaper`, `SeedPaper`
- All functions re-exported from [`./services/index.ts`](./services/index.md)

## Main Design Choices & Trade-offs

- Provides a clean programmatic surface for importing the recommender's building blocks outside the CLI.

## Known Limitations & Relevant Issues

- `MatchingPaper` and `ConfigOptions` are not re-exported from this top-level barrel.
- Uses `export * from "./services"` without a `.js` extension (works under TypeScript `module: "Preserve"` / bundlers, but Node's native ESM loader requires explicit extensions or directory resolution).
