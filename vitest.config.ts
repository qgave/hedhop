import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react-swc';
import path from 'path';

export default defineConfig({
    plugins: [react()],

    test: {
        globals: true,
        environment: 'happy-dom',
        include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
        exclude: [
            'node_modules',
            'dist',
            'tests/unit/reactivity/signals.test.ts',
        ],

        coverage: {
            provider: 'v8',
            reporter: ['text', 'html', 'json'],
            include: ['src/**/*.ts', 'src/**/*.tsx'],
            exclude: [
                'src/**/*.d.ts',
                'src/**/index.ts',
            ],
            thresholds: {
                statements: 60,
                branches: 50,
                functions: 60,
                lines: 60,
            },
        },

        benchmark: {
            include: ['tests/benchmarks/**/*.bench.ts'],
            reporters: ['default'],
        },
    },

    resolve: {
        alias: {
            'hedhop': path.resolve(__dirname, './src'),
        },
    },
});
