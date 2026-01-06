import { defineConfig } from 'vitest/config'
import path from 'node:path'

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
        projects: [
            {
                test: {
                    name: 'unit',
                    environment: 'node',
                    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
                    exclude: [
                        'tests/unit/adapters/cloudflare-worker.test.ts',
                        'tests/unit/adapters/vercel-runtime.test.ts',
                    ],
                    sequence: { groupOrder: 0 },
                },
            },
            {
                // Native import() of generated ESM files needs the VM pool to get
                // a dynamic-import callback under Vitest (vitest-dev/vitest#960).
                test: {
                    name: 'adapter-runtime',
                    environment: 'node',
                    include: [
                        'tests/unit/adapters/cloudflare-worker.test.ts',
                        'tests/unit/adapters/vercel-runtime.test.ts',
                    ],
                    pool: 'vmThreads',
                    sequence: { groupOrder: 0 },
                },
            },
            {
                test: {
                    name: 'integration',
                    environment: 'node',
                    include: ['tests/integration/**/*.test.ts', 'tests/integration/**/*.test.tsx'],
                    testTimeout: 30_000,
                    hookTimeout: 30_000,
                    maxWorkers: 2,
                    sequence: { groupOrder: 1 },
                },
            },
            {
                test: {
                    name: 'property',
                    environment: 'node',
                    include: ['tests/property/**/*.test.ts', 'tests/property/**/*.test.tsx'],
                    testTimeout: 30_000,
                    sequence: { groupOrder: 0 },
                },
            },
        ],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'html', 'json'],
            include: ['src/**/*.ts', 'src/**/*.tsx'],
            exclude: [
                'src/**/*.d.ts',
                'src/**/index.ts',
                'src/docs/**',
            ],
            thresholds: {
                statements: 80,
                branches: 82,
                functions: 80,
                lines: 80,
            },
        },
    },
})
