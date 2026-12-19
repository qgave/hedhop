# Hedhop

A React 19 meta-framework with RSC (React Server Components) support, file-based routing, and streaming SSR, powered by Vite.

- [Architecture](https://github.com/qgave/hedhop/blob/main/ARCHITECTURE.md)
- [Migration guide](https://github.com/qgave/hedhop/blob/main/docs/MIGRATION.md)
- [Changelog](https://github.com/qgave/hedhop/blob/main/CHANGELOG.md)
- [Security policy](https://github.com/qgave/hedhop/blob/main/SECURITY.md)
- [Contributing](https://github.com/qgave/hedhop/blob/main/CONTRIBUTING.md)

## Features

- **RSC Support**: First-class support for React Server Components.
- **Streaming SSR**: The shell is sent before slow `Suspense` boundaries resolve.
- **Route mounting**: Declare routes with a small DSL and mount page directories
  (`route('/demo').mount('pages/demo')`).
- **Server Actions**: Client components can call `'use server'` functions.
- **Typed config**: `hedhop.config.ts` is validated by a single zod schema.
- **Node + Edge adapters**: Node, Vercel (Node) and Cloudflare Workers with Static Assets
  (`nodejs_compat`).
- **CLI**: `hedhop dev`, `build`, `start`, `preview`, `check`, `info`.
- **Vite Powered**: Leverages the speed and ecosystem of Vite.

## Requirements

- Node.js `^22.18.0 || ^24.11.0 || >=26.0.0`
- ESM-only package: Hedhop is published as ESM (`"type": "module"`) with no CommonJS build.
  Use it from an ESM project or a bundler.
- React and React DOM `~19.3.1`
- Vite `^8.0.0` (tested with Vite 8.4.4)
- `@vitejs/plugin-rsc` `~0.5.41`
- `@vitejs/plugin-react` `^6.0.0`
- `react-server-dom-webpack` `~19.3.1` (required peer for the RSC pipeline and Server
  Actions)
- TypeScript users: `@types/node`, `@types/react` and `@types/react-dom` are optional peer
  dependencies; keep them in your project's devDependencies.

### Supported matrix (Hedhop 2.0)

| Component | Tested version | Peer range |
| --- | --- | --- |
| Node.js | 22, 24, 26 | `^22.18.0 \|\| ^24.11.0 \|\| >=26.0.0` |
| React / React DOM | 19.3.1 | `~19.3.1` |
| Vite | 8.4.4 | `^8.0.0` |
| `@vitejs/plugin-rsc` | 0.5.41 | `~0.5.41` |
| `@vitejs/plugin-react` | 6.3.1 | `^6.0.0` |
| `react-server-dom-webpack` | 19.3.1 | `~19.3.1` |

## Installation

Create a new project with the `create-hedhop` CLI:

```bash
npm create hedhop@latest
```

Follow the prompts to configure the project. You can also pass the project name directly:

```bash
npm create hedhop@latest my-project
```

The CLI scaffolds the default Vite and React template and installs its dependencies.
Pass `--no-install` to skip the install step:

```bash
npm create hedhop@latest my-project --no-install
```

## Usage

### Update `vite.config.ts`

To start using Hedhop, add the plugin to your Vite configuration:

```typescript
import { defineConfig } from 'vite';
import { hedhop } from 'hedhop/vite';

export default defineConfig({
  plugins: [hedhop()],
});
```

### Hedhop Configuration

Create a `hedhop.config.ts` file in your root directory to customize framework behavior:

```typescript
// hedhop.config.ts
import type { HedhopConfig } from 'hedhop';

const config: HedhopConfig = {
    debug: false,
    hmr: true,

    routing: {
        trailingSlash: false,
    },
};

export default config;
```

The dev and production servers listen on `127.0.0.1` by default. To expose the server on
your local network (Vite's `Network` URLs), opt in explicitly:

```typescript
// hedhop.config.ts
import type { HedhopConfig } from 'hedhop';

export default {
    server: {
        host: '0.0.0.0',
    },
} satisfies HedhopConfig
```

### Application Entry Point

Create a `src/app.tsx` file exporting your document skeleton and router instance:

```tsx
// src/app.tsx
export { Skeleton as default } from './skeleton'
export { default as router } from './router'
```

Define routes with the `Router` class in `src/router.tsx`. All module refs are
relative to `src/` (there is no path alias):

```tsx
// src/router.tsx
import { Router, route, layout } from 'hedhop'

const router = new Router()

router.map(
    layout('layouts/app').children([
        route('/').page('pages/home'),
        route('/about').page('pages/about'),
        // Dynamic segments work too: route('/users/:id').page('pages/user'),
    ]),
    // Mount a directory subtree: pages/demo/index.tsx -> /demo, etc.
    route('/demo').mount('pages/demo')
)
router.notFound('pages/404')
router.error('pages/500')
router.debug(true)

export default router
```

Per-route middleware is supported: `route('/admin').middleware(auth).page('pages/admin')`.

Define the document skeleton in `src/skeleton.tsx`:

```tsx
// src/skeleton.tsx
import { Head, Body } from 'hedhop'
import './style.css'

export const Skeleton = () => (
    <html lang="en">
        <Head>
            <meta charSet="UTF-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        </Head>
        <Body />
    </html>
)
```

`Head` renders the `<head>` element (page `meta` from each page's `config` plus your
children). `Body` renders `<body>` with the routed page inside `#eidra`.

### Folder Structure

Routes are declared with the `Router` class (see above), pointing at modules under `src/`:

```
src/
  app.tsx         -> exports { Skeleton as default, router }
  router.tsx      -> Router instance
  skeleton.tsx    -> document shell (Head + Body)
  layouts/
    app.tsx       -> layout wrapper
  pages/
    home.tsx      -> page component + optional config
    demo/
      index.tsx   -> mounted at /demo via route('/demo').mount('pages/demo')
```

Mounted directories map `index.tsx` to the mount point and nested files to subpaths
(`pages/demo/test/index.tsx` -> `/demo/test`). `[id].tsx` inside a mount becomes a
`:id` param segment.

### Page Configuration

Pages can export a `config` object to define metadata like title and description.

```tsx
// src/pages/home.tsx
import type { PageConfig } from 'hedhop';

const HomePage = () => {
    return (
        <div>
            <h1>Home page</h1>
        </div>
    );
};

export const config: PageConfig = {
    meta: {
        title: 'Home - Hedhop Framework',
        description: 'Welcome to the Hedhop Framework'
    }
};

export default HomePage;
```

Pages can be async Server Components to fetch data directly:

```tsx
// src/pages/notes/index.tsx
import { readNotes } from '../../lib/db';

export default async function NotesPage() {
    const notes = await readNotes();
    return (
        <ul>
            {notes.map((n) => <li key={n.id}>{n.text}</li>)}
        </ul>
    );
}
```

### API Routes

Pages can also export method handlers (`GET`, `POST`, `PUT`, `DELETE`, …). Non-GET
requests to the page URL are dispatched to the matching handler instead of rendering:

```tsx
// src/pages/notes/index.tsx
import type { APIHandler } from 'hedhop';
import { addNote } from '../../lib/db';

export const POST: APIHandler = async ({ request }) => {
    const body = await request.json() as { text?: unknown };
    if (typeof body.text !== 'string' || !body.text.trim()) {
        return Response.json({ error: 'text is required' }, { status: 400 });
    }
    return Response.json({ note: await addNote(body.text.trim()) }, { status: 201 });
};
```

A matched route without a handler for the request method responds `405 Method Not Allowed`.

### Client Components

Server Components are the default. To use client-side features like `useState` or `useEffect`, add the `"use client"` directive.

```tsx
// src/components/Counter.tsx
"use client";

import { useState } from 'react';

export default function Counter() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>Count: {count}</button>;
}
```

## Public Entrypoints

| Specifier | Environment | Exports |
| --- | --- | --- |
| `hedhop` | Server + client | Server-safe `Head`/`Body`/`StreamBoundary`, client components, router DSL, hooks, types and `VERSION` |
| `hedhop/client` | Client | Navigation, hydration runtime, params and client hooks |
| `hedhop/server` | Server | Router engine, request context, SSR transforms, cache and security helpers |
| `hedhop/components` | Client | Client-only components: `Link`, `Image`, `Island` and error boundaries |
| `hedhop/data` | Server + client | Cache and query primitives |
| `hedhop/config` | Server | `defineConfig`, config types and config loader |
| `hedhop/api` | Server + client | Public API aggregator (router DSL, hooks, types, `VERSION`) |
| `hedhop/vite` | Build/Node | Vite plugin (`hedhop`) and config loader helpers |
| `hedhop/adapters/node` | Node | `createNodeServer` production server |
| `hedhop/adapters/vercel` | Build/Node | Vercel adapter plugin |
| `hedhop/adapters/cloudflare` | Build/Edge | Cloudflare Workers (Static Assets) adapter plugin |
| `hedhop/package.json` | Node | Package metadata |

## Security

- `security.csp: 'enforce'` enables a nonce-based CSP (default: Report-Only); use `'off'` to omit CSP headers, nonces and the `csp-nonce` meta tag for minimal HTML.
- Set `HEDHOP_ACTIONS_KEY` to encrypt Server Action closures; keep it secret and rotate it if exposed.
- Set `HEDHOP_ORIGIN` behind proxies for strict origin checks.
- Configure `security.allowedOrigins`, `security.trustSameSite` and explicit
  `security.exemptPaths` (for example signed webhooks) instead of weakening the default
  same-origin checks globally.
- To report a vulnerability privately, follow the [security policy](https://github.com/qgave/hedhop/blob/main/SECURITY.md).

## Server Actions

- Reachability is enforced in production from a build-time manifest; actions
  unreachable from the current page return `404`.
- Keep unrelated actions in separate `'use server'` modules for tighter reachability.
- Pages render fully on the server by default. Use `suspense: true` (or `<Suspense>` / `<StreamBoundary>`) to opt into streaming fallback HTML; React's streaming updates use inline runtime scripts. Set `streaming: false` to resolve Suspense before sending HTML without inline scripts.

## CLI

```bash
hedhop dev       # development server
hedhop build     # production build
hedhop start     # Node production server (--hostname/--host, not -h; -h is help)
hedhop preview   # preview the production build
hedhop check     # validate config and project structure (--json for CI)
hedhop info      # versions + resolved config
```

## Documentation

- [All guides (API, deployment, security, caching, performance, accessibility, testing)](https://github.com/qgave/hedhop/blob/main/docs/README.md)
- [Architecture](https://github.com/qgave/hedhop/blob/main/ARCHITECTURE.md)
- [Contributing](https://github.com/qgave/hedhop/blob/main/CONTRIBUTING.md)
- [Changelog](https://github.com/qgave/hedhop/blob/main/CHANGELOG.md)
- [Migration from 1.x to 2.0](https://github.com/qgave/hedhop/blob/main/docs/MIGRATION.md)
- [Error catalog](https://github.com/qgave/hedhop/blob/main/docs/ERRORS.md)
- [Stability policy](https://github.com/qgave/hedhop/blob/main/docs/STABILITY.md)
- [Security policy](https://github.com/qgave/hedhop/blob/main/SECURITY.md)

## License

MIT © [qgave](https://github.com/qgave)
