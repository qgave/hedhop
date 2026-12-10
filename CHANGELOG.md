# Changelog

Notable changes to Hedhop are recorded here. Releases follow [Semantic Versioning](https://semver.org/).

## [2.0.0] - 2026-12-19

Hedhop 2.0 is the first release with the explicit routing API, the `Head`/`Body`
document model, Server Action manifests, and Node, Vercel and Cloudflare Workers
adapters in one package.

### Added

- `Router`, `route()` and `layout()` for declaring routes in `src/router.tsx`; pages and
  mounted directories are resolved relative to `src/`.
- `Head` and `Body` components for building the document skeleton, with streaming
  `Suspense` boundaries and an optional client-only fallback.
- Server Actions backed by a build-time reachability manifest. Actions that are not
  reachable from the current page return `404` in production.
- Method handlers (`GET`, `POST`, `PUT`, `DELETE`, ...) exported from page modules as
  API routes, with `405` responses when a route does not handle the request method.
- Query helpers (`query`, `optimistic`, `invalidate`, `clearQueries`, `subscribeQuery`)
  and tagged cache primitives with TTL and request-scoped storage.
- Client navigation with prefetching, focus management, scroll restoration, metadata
  updates and route-change announcements.
- Island hydration strategies, lazy element observation and responsive `Image`
  placeholders.
- Deployment adapters for Node, Vercel and Cloudflare Workers with Static Assets.
- CLI commands for `hedhop dev`, `build`, `start`, `preview`, `check` and `info`.
- Public entrypoints `hedhop/components`, `hedhop/config`, `hedhop/api` and
  `hedhop/package.json`.

### Changed

- Minimum runtime is Node.js `^22.18.0 || ^24.11.0 || >=26.0.0`.
- Peer requirements are React / React DOM / `react-server-dom-webpack` `~19.3.1`, Vite
  `^8.0.0`, `@vitejs/plugin-rsc` `~0.5.41` and `@vitejs/plugin-react` `^6.0.0`.
- The package is ESM-only and publishes `types`, `import` and `default` conditions for
  every public subpath.
- `hedhop.config.ts` is validated by one zod schema with `routing`, `server`, `security`
  and per-mode `env` sections.
- The former `RootLayout` and `RouterConfig`-in-`src/app.tsx` convention is replaced by
  a skeleton component plus a `Router` instance. Module references no longer use `@/`;
  write them relative to `src/`.
- The page container rendered by `Body` uses `#eidra` instead of `#app-root`.

### Security

- Added per-request CSP nonces and configurable `Content-Security-Policy`,
  `Strict-Transport-Security`, `X-Content-Type-Options` and related headers.
- Added same-origin checks, signed CSRF tokens and configurable origin allowlists and
  exempt paths for Server Actions and form submissions.
- Added signed session helpers, cookie hardening, URL and filename sanitizers, and
  redacted error digests for streamed error responses.
- Server Action closures are encrypted with `HEDHOP_ACTIONS_KEY`; keep the key secret
  and rotate it if it is exposed.

### Removed

- The legacy `src/api`, `src/engine`, `src/features`, `src/internal`, `src/runtime` and
  root `runtime/` folders.
- The `@/` path alias.
- The `tsup` build configuration and the npm lockfile; the repository uses pnpm and
  `tsdown`.
