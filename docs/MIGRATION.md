# Migrating from Hedhop 1.x to 2.0

This guide covers the changes needed to move an existing Hedhop 1.x application to
2.0. Keep the 1.x release installed until the new build passes your checks; there is no
automatic codemod.

## Requirements

Hedhop 2.0 is ESM-only and requires:

- Node.js `^22.18.0 || ^24.11.0 || >=26.0.0`
- React, React DOM and `react-server-dom-webpack` `~19.3.1`
- Vite `^8.0.0`
- `@vitejs/plugin-rsc` `~0.5.41`
- `@vitejs/plugin-react` `^6.0.0`

Install the framework and its peer dependencies together. If you use TypeScript,
keep the optional type packages in `devDependencies`:

```bash
npm install hedhop react react-dom react-server-dom-webpack vite @vitejs/plugin-rsc @vitejs/plugin-react
npm install --save-dev @types/node @types/react @types/react-dom
```

`vite.config.ts` still uses the `hedhop()` plugin:

```typescript
import { defineConfig } from 'vite';
import { hedhop } from 'hedhop/vite';

export default defineConfig({
  plugins: [hedhop()],
});
```

## Replace the application entry and root layout

In 1.x, `src/app.tsx` exported a `RouterConfig` and a `RootLayout` component. In 2.0,
split those responsibilities. `src/app.tsx` exports the document skeleton as its
default export and the router as a named `router` export.

Before, in `src/app.tsx`:

```tsx
import { type ReactNode } from 'react';
import { Head, type RouterConfig } from 'hedhop';
import '@/styles/globals.css';

export const router: RouterConfig = {
  routes: [
    {
      layout: '@/layouts/app',
      children: [
        { path: '/', page: '@/pages/home' },
        { path: '/demo', mount: '@/pages/demo' },
      ],
    },
  ],
  notFound: '@/pages/404',
  error: '@/pages/500',
  debug: true,
};

export const RootLayout = ({ children }: { children: ReactNode }) => (
  <html lang="en">
    <head>
      <Head />
    </head>
    <body>
      <div id="app-root">{children}</div>
    </body>
  </html>
);
```

Create `src/skeleton.tsx` with `Head` and `Body`:

```tsx
// src/skeleton.tsx
import { Head, Body } from 'hedhop';
import './style.css';

export const Skeleton = () => (
  <html lang="en">
    <Head>
      <meta charSet="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    </Head>
    <Body />
  </html>
);
```

Then keep `src/app.tsx` small:

```tsx
// src/app.tsx
export { Skeleton as default } from './skeleton';
export { default as router } from './router';
```

`Body` renders the routed page inside `#eidra`. If your styles or client code target
the old `#app-root` container, update those selectors.

## Move routes to `src/router.tsx`

Path references are now relative to `src/`, and the `@/` alias is gone. Replace
`@/pages/home` with `pages/home`, `@/layouts/app` with `layouts/app`, and so on.

Before, route declarations lived in the `RouterConfig` object shown above. After, use a
`Router` instance in `src/router.tsx`:

```tsx
// src/router.tsx
import { Router, route, layout } from 'hedhop';

const router = new Router();

router.map(
  layout('layouts/app').children([
    route('/').page('pages/home'),
    route('/users/:id').page('pages/user'),
  ]),
  route('/demo').mount('pages/demo'),
);

router.notFound('pages/404');
router.error('pages/500');
router.debug(true);

export default router;
```

The common replacements are:

| 1.x route entry | 2.0 declaration |
| --- | --- |
| `{ path: '/', page: '@/pages/home' }` | `route('/').page('pages/home')` |
| `{ path: '/demo', mount: '@/pages/demo' }` | `route('/demo').mount('pages/demo')` |
| `{ layout: '@/layouts/app', children: [...] }` | `layout('layouts/app').children([...])` |
| `notFound: '@/pages/404'` | `router.notFound('pages/404')` |
| `error: '@/pages/500'` | `router.error('pages/500')` |
| `debug: true` | `router.debug(true)` |

Per-route middleware can be attached in the chain, for example
`route('/admin').middleware(auth).page('pages/admin')`.

### Mounted directories

A mounted directory keeps its directory layout, but route matching now starts from the
explicit mount point declared in `src/router.tsx`. `pages/demo/index.tsx` responds at
`/demo`, nested files map to subpaths, and `[id].tsx` inside a mount becomes a `:id`
parameter segment. Normal routes can also use explicit `:param` segments such as
`route('/users/:id').page('pages/user')`.

## Update configuration

`hedhop.config.ts` is validated by a strict zod schema in 2.0. Existing `debug`, `hmr`
and `routing.trailingSlash` keys are still valid. You can define a config with
`defineConfig`:

```typescript
// hedhop.config.ts
import { defineConfig } from 'hedhop';

export default defineConfig({
  routing: {
    trailingSlash: false,
  },
  security: {
    csp: 'enforce',
  },
  server: {
    host: '127.0.0.1',
  },
});
```

The default host is `127.0.0.1`. Set `server.host` to `0.0.0.0` only when you intend to
expose the dev server on your network. Security settings such as `allowedOrigins`,
`trustSameSite` and `exemptPaths` belong under `security`. Unrecognized top-level or
nested keys now fail validation with `HEDHOP_E1001`.

## Check imports and entrypoints

The public entrypoints are:

- `hedhop` for server-safe UI, client components, router DSL, hooks, types and `VERSION`
- `hedhop/client` for navigation, hydration state and browser hooks
- `hedhop/server` for the router engine, request context, SSR transforms, cache and security helpers
- `hedhop/components` for `Link`, `Image`, `Island` and error boundaries
- `hedhop/data` for cache and query primitives
- `hedhop/config` for `defineConfig` and config types
- `hedhop/api` for the router DSL, hooks and public types
- `hedhop/vite` for the Vite plugin
- `hedhop/adapters/node`, `hedhop/adapters/vercel` and `hedhop/adapters/cloudflare` for deployment adapters

If you import server-only helpers, prefer `hedhop/server`; if you import browser hooks
or components, prefer `hedhop/client` or `hedhop/components`. The package now publishes
`types`, `import` and `default` for every public subpath. Custom imports from internal
paths such as `src/...` or `src/runtime/...` are not supported; move to the public
entrypoints or your own local modules.

The Node adapter in `hedhop/adapters/node` exposes `createNodeServer` for a custom
production server. The CLI now provides these commands:

```bash
hedhop dev       # development server
hedhop build     # production build
hedhop start     # Node production server
hedhop preview   # preview the production build
hedhop check     # validate config and project structure (--json for CI)
hedhop info      # versions and resolved config
```

For `hedhop start`, use `--hostname` or `--host` to change the bind address; `-h` is
help.

## Verify the migration

1. Run `hedhop check` to catch config schema errors and missing route references.
2. Run `hedhop build` and fix any remaining imports that still use `@/` or internal
   paths.
3. Start the production server with `hedhop start` and test dynamic routes, mounted
   directories, API handlers, Server Actions and your not-found/error pages.
4. If you use TypeScript, run your project's typecheck against the new entrypoints.
5. If you deploy with a custom adapter or server, confirm it calls `createNodeServer`
   or the Vercel/Cloudflare adapter from 2.0 rather than the removed runtime folders.

The full set of user-visible changes is listed in [`../CHANGELOG.md`](../CHANGELOG.md).
If you need to roll back, reinstall `hedhop@1.0.0` and restore the previous
`src/app.tsx` and dependency versions.
