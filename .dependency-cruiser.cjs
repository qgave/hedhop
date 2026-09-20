// Architectural guardrails for the framework source.
// The layer rationale lives in docs/adr/0004-architecture-layers.md.
module.exports = {
    forbidden: [
        {
            name: 'no-circular',
            severity: 'error',
            comment: 'Circular dependencies hide coupling and break tree-shaking.',
            from: {},
            to: { circular: true },
        },
        {
            name: 'entries-public-only',
            severity: 'error',
            comment: 'Runtime entries may only import public framework entrypoints or private entry-runtime helpers.',
            from: { path: '^entries/' },
            to: { path: '^src/', pathNot: '^(src/public/|src/entry-runtime/|src/index\\.ts$)' },
        },
        {
            name: 'core-not-to-entry-runtime',
            severity: 'error',
            comment: 'Core modules must not depend on entry-runtime composition helpers.',
            from: { path: '^src/', pathNot: '^(src/entry-runtime/|src/public/|src/index\\.ts$)' },
            to: { path: '^src/entry-runtime/' },
        },
        {
            name: 'public-barrels-not-imported-internally',
            severity: 'error',
            comment: 'Internal modules import siblings directly, never through public barrels.',
            from: { path: '^src/', pathNot: '^(src/public/|src/index\\.ts$)' },
            to: { path: '^src/public/' },
        },
        {
            name: 'core-not-to-integrations',
            severity: 'error',
            comment: 'Runtime core does not depend on Vite, CLI or deployment adapters.',
            from: {
                path: '^src/',
                pathNot: '^(src/integrations/|src/cli/|src/public/|src/security/|src/entry-runtime/|src/index\\.ts$)',
            },
            to: { path: '^src/(integrations|cli|security)/' },
        },
        {
            name: 'runtime-portable-no-node',
            severity: 'error',
            comment: 'Portable runtime modules (router, ui, data, ...) must not use Node built-ins.',
            from: {
                path: '^src/(router|navigation|hydration|rendering|data|ui|hooks|types|shared|request)/',
            },
            to: { dependencyTypes: ['core'] },
        },
    ],
    options: {
        doNotFollow: {
            path: 'node_modules',
        },
        tsConfig: {
            fileName: 'tsconfig.json',
        },
        tsPreCompilationDeps: true,
        exclude: {
            path: '(^|/)(node_modules|dist|\\.tmp|coverage|tests/fixtures)/',
        },
    },
}
