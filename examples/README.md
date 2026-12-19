# Hedhop Examples

Small, standalone applications that consume the published `hedhop` package (no source
aliases, no monorepo workspace membership). Use them as a starting point or a reference
for wiring Hedhop into a consumer project.

## `minimal`

A tiny Hedhop 2.0 app with:

- `hedhop.config.ts` (typed config via `defineConfig`)
- `vite.config.ts` using `hedhop()` from `hedhop/vite`
- `src/app.tsx` exporting `Skeleton` (default) and `router`
- `src/router.tsx` declaring `/` and `/about` plus a 404 page
- `src/skeleton.tsx` with `Head` + `Body`
- `src/pages/home.tsx`, `src/pages/about.tsx` (async Server Component),
  `src/pages/404.tsx`

### Run it

The example is intentionally **not** part of the package or its `pnpm-workspace.yaml`, so
the root `pnpm install` does not install its dependencies. To run it, copy the directory
outside this repository (recommended, so your package manager does not resolve the
repository's root config) and install:

```bash
cp -R examples/minimal ~/hedhop-minimal
cd ~/hedhop-minimal
npm install
npm run dev
```

Then open <http://127.0.0.1:7105>.

Other scripts:

```bash
npm run build    # production build -> dist/{client,rsc,ssr}
npm run start    # Node production server (default http://127.0.0.1:7105)
npm run preview  # same production server for a built app
npm run check    # validate hedhop.config.ts and required structure
```

`npm install` resolves `hedhop@^2.0.0` from the registry. To test a local build of the
package without publishing, build and pack the framework and point the dependency at the
tarball instead:

```bash
# From the repository root
pnpm build
pnpm pack --pack-destination /tmp

# In your copy of the example
npm install /tmp/hedhop-2.0.0.tgz
```

### Requirements

- Node.js `^22.18.0 || ^24.11.0 || >=26.0.0`
- ESM project (`"type": "module"`)
- React/React DOM `~19.3.1`, Vite `^8.0.0`, `@vitejs/plugin-rsc` `~0.5.41`,
  `@vitejs/plugin-react` `^6.3.1`, `react-server-dom-webpack` `~19.3.1`
- For RSC/Server Actions, keep `react-server-dom-webpack` installed at the matching
  version (it is an optional peer of `hedhop`, declared explicitly here).

The example deliberately has no client components, Server Actions, layouts or CSS
framework integration; see the package [README](../README.md) and
[docs](../docs/README.md) for those features.
