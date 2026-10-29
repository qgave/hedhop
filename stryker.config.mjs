// Scoped mutation testing for pure, security-sensitive helpers. It runs on
// demand and on a schedule, not as a per-PR gate; tune thresholds from
// measured baselines and keep high-risk modules in scope.
export default {
    packageManager: 'pnpm',
    plugins: ['@stryker-mutator/vitest-runner'],
    testRunner: 'vitest',
    vitest: {
        configFile: 'vitest.mutation.config.ts',
        related: true,
    },
    mutate: [
        'src/router/path.ts',
        'src/security/sanitize.ts',
        'src/security/session.ts',
        'src/shared/utils/cookies.ts',
        'src/shared/utils/form.ts',
        'src/data/stable-stringify.ts',
    ],
    reporters: ['clear-text', 'progress', 'json'],
    jsonReporter: { fileName: 'reports/mutation/mutation.json' },
    thresholds: { high: 95, low: 88, break: 82 },
    concurrency: 2,
    timeoutMS: 30_000,
    timeoutFactor: 2,
    tempDirName: '.stryker-tmp',
    cleanTempDir: true,
}
