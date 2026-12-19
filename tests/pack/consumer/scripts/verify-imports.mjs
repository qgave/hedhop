#!/usr/bin/env node
// packed-tarball smoke test: import every public subpath from node_modules (no aliases), check client boundary + version

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const packageJsonPath = require.resolve('hedhop/package.json');
const packageRoot = path.dirname(packageJsonPath);
const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));

if (fs.existsSync(path.join(packageRoot, 'src'))) {
    throw new Error('[hedhop] packed consumer resolved a package that ships src/');
}

const componentsSource = fs.readFileSync(path.join(packageRoot, 'dist/components.js'), 'utf8');
if (!/^\s*["']use client["']/.test(componentsSource)) {
    throw new Error('[hedhop] dist/components.js is missing the "use client" directive');
}

const entrypoints = [
    'hedhop',
    'hedhop/client',
    'hedhop/server',
    'hedhop/components',
    'hedhop/data',
    'hedhop/config',
    'hedhop/api',
    'hedhop/vite',
    'hedhop/adapters/node',
    'hedhop/adapters/vercel',
    'hedhop/adapters/cloudflare',
];

const loaded = {};
for (const specifier of entrypoints) {
    loaded[specifier] = await import(specifier);
}

if (loaded.hedhop.VERSION !== pkg.version) {
    throw new Error(`[hedhop] VERSION mismatch: runtime ${loaded.hedhop.VERSION}, package ${pkg.version}`);
}
if (loaded['hedhop/api'].VERSION !== pkg.version) {
    throw new Error(`[hedhop] hedhop/api VERSION mismatch: runtime ${loaded['hedhop/api'].VERSION}, package ${pkg.version}`);
}

const expected = {
    hedhop: ['Head', 'Body', 'StreamBoundary', 'Link', 'Image', 'Island', 'Router', 'route', 'navigate', 'useParams', 'HedhopConfigError'],
    'hedhop/client': ['navigate', 'useParams', 'useLocation', 'globalDelegator'],
    'hedhop/server': ['getRequest', 'matchRoute', 'applySecurityHeaders', 'createSessionCookie'],
    'hedhop/components': ['Link', 'Image', 'Island', 'ErrorBoundary'],
    'hedhop/data': [
        'cachedFetch',
        'cachedOperation',
        'stableStringify',
        'cache',
        'MemoryCache',
        'defineCache',
        'createTypedCache',
        'query',
        'optimistic',
        'invalidate',
        'clearQueries',
        'subscribeQuery',
    ],
    'hedhop/config': ['defineConfig', 'defaults', 'loadHedhopConfig', 'HedhopConfigError'],
    'hedhop/api': ['Router', 'route', 'moduleRef', 'VERSION', 'HedhopConfigError'],
    'hedhop/vite': ['hedhop', 'default', 'loadHedhopConfigWithMeta'],
    'hedhop/adapters/node': ['createNodeServer'],
    'hedhop/adapters/vercel': ['vercel', 'default'],
    'hedhop/adapters/cloudflare': ['cloudflare', 'default'],
};

for (const [specifier, names] of Object.entries(expected)) {
    for (const name of names) {
        if (!(name in loaded[specifier])) {
            throw new Error(`[hedhop] ${specifier} is missing expected export "${name}"`);
        }
    }
}

console.log(`[hedhop] imported ${entrypoints.length} public entrypoints from hedhop@${pkg.version}`);
