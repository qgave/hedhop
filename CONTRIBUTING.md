# Contributing to Hedhop

## Requirements

- Node `^22.18.0 || ^24.11.0 || >=26.0.0` (CI covers 22, 24 and 26)
- pnpm 12+ (root `packageManager` pins `pnpm@12.30.1`)

## Setup

```bash
pnpm install
```

## Daily commands

| Command | Purpose |
|---|---|
| `pnpm typecheck` | Typecheck framework source + `entries/` |
| `pnpm test` | Unit + integration + property tests |
| `pnpm test:property` | Property-based invariants (`fast-check`) |
| `pnpm test:coverage` | Coverage with thresholds |
| `pnpm lint` | Biome lint |
| `pnpm check:boundaries` | Structural guardrails |
| `pnpm build` | Build `dist/` with tsdown + assert dist client boundaries |
| `pnpm check:pkg` | Pack, publint, attw, install tarball in temp consumer, typecheck + import all subpaths |

## Where things live

- `entries/` — the three thin runtime composition roots. They import `hedhop/*`,
  private `#entry-runtime/*` helpers and external packages, and are shared by source
  (dev aliases / package imports aliases) and dist (package `exports`/`imports`).
- `src/entry-runtime/` — private runtime helpers for the entries (`rsc/`, `ssr/`,
  `client/`), built to `dist/entry-runtime/*` and exposed only via
  `package.json#imports`. Do not re-export them from public barrels; see ADR-0005.
- `src/public/` — public subpath barrels.
- `src/router/`, `src/navigation/`, `src/request/`, `src/rendering/`, `src/data/`,
  `src/config/`, `src/ui/`, `src/hooks/`, `src/types/` — the live framework.
- `src/integrations/` — Vite plugin and deployment adapters.

## Rules

1. One concept, one folder. No `api/`, `engine/`, `runtime/`, `features/` or `internal/`.
2. `src/` only contains folders plus `index.ts`.
3. Client-only modules start with `'use client'`; keep `Head`/`Body` out of
   `src/public/components.ts` (that entry is bundled as a client boundary). The build
   groups these modules into `"use client"` chunks; `check-dist-boundaries.mjs` fails the
   build if a client-marked source ends up in an unmarked chunk.
4. `entries/` must only import `hedhop/*`, `#entry-runtime/{rsc,ssr,client}` and
   external packages. Keep Vite/plugin compile-time primitives in `entries/` and inject
   them into `src/entry-runtime/*` helpers; never import `src/entry-runtime/*` from core
   modules.
5. Add a test at the lowest level that reproduces every bug.
6. Do not mix structural refactors with behavior changes in the same commit.
7. Releases are tag-driven (`vX.Y.Z`) via `.github/workflows/publish.yml` using npm
   Trusted Publishing (OIDC). Keep `VERSION` (`src/shared/constants/index.ts`),
   `package.json#version`, `CHANGELOG.md` and the git tag in sync; `pnpm check` includes
   the package metadata test.
