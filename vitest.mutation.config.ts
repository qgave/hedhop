import path from 'node:path'
import { defineConfig } from 'vitest/config'

// Focused configuration for Stryker: node-only unit tests, no coverage
// instrumentation or property-test budgets. Stryker's per-test coverage
// analysis selects only the tests that cover each mutant.
const src = path.resolve(process.cwd(), 'src')

export default defineConfig({
    resolve: {
        alias: {
            '#entry-runtime/rsc': path.join(src, 'entry-runtime/rsc.ts'),
            '#entry-runtime/ssr': path.join(src, 'entry-runtime/ssr.ts'),
            '#entry-runtime/client': path.join(src, 'entry-runtime/client.ts'),
            'hedhop/client': path.join(src, 'public/client.ts'),
            'hedhop/server': path.join(src, 'public/server.ts'),
            'hedhop/components': path.join(src, 'public/components.ts'),
            'hedhop/config': path.join(src, 'public/config.ts'),
            'hedhop/api': path.join(src, 'public/api.ts'),
            'hedhop/data': path.join(src, 'public/data.ts'),
            'hedhop/vite': path.join(src, 'public/vite.ts'),
            'hedhop': path.join(src, 'index.ts'),
        },
    },
    test: {
        environment: 'node',
        include: [
            'tests/unit/**/*.test.ts',
            'tests/unit/**/*.test.tsx',
            'tests/property/**/*.test.ts',
        ],
        env: { FC_RUNS: '25', FC_SEED: '20261219' },
        testTimeout: 10_000,
        hookTimeout: 10_000,
    },
})
