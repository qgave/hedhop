import { join, resolve, relative, isAbsolute } from 'node:path';
import type { Plugin, ViteBuilder } from 'vite';

export interface BuildAdapterOptions {
    outDir?: string;
    rootDir?: string;
    debug?: boolean;
}

export interface ResolvedBuildAdapterPaths {
    outDir: string;
    rootDir: string;
    debug: boolean;
}

export const resolveBuildAdapterPaths = (
    defaultOutDir: string,
    options: BuildAdapterOptions
): ResolvedBuildAdapterPaths => ({
    outDir: options.outDir ?? defaultOutDir,
    rootDir: resolve(options.rootDir ?? process.cwd()),
    debug: options.debug ?? false,
});

export const distDir = (rootDir: string, ...segments: string[]): string =>
    join(rootDir, 'dist', ...segments);

const isSameOrAncestor = (ancestor: string, descendant: string): boolean => {
    const rel = relative(ancestor, descendant);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

export const assertSafeOutputDir = (
    outputDir: string,
    rootDir: string,
    label: string
): void => {
    const normalizedRoot = resolve(rootDir);
    const normalizedOutput = resolve(outputDir);
    const rel = relative(normalizedRoot, normalizedOutput);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
        throw new Error(`[${label}] outDir must be inside the project root: ` + outputDir);
    }
    const protectedDirs = [
        distDir(normalizedRoot, 'rsc'),
        distDir(normalizedRoot, 'ssr'),
        distDir(normalizedRoot, 'client'),
    ];
    if (protectedDirs.some((dir) =>
        isSameOrAncestor(dir, normalizedOutput) || isSameOrAncestor(normalizedOutput, dir)
    )) {
        throw new Error(
            `[${label}] outDir must not contain or be inside the dist source directories: ` + outputDir
        );
    }
};

export const createBuildAdapterPlugin = (
    pluginName: string,
    label: string,
    options: ResolvedBuildAdapterPaths & { outputDetails?: () => unknown[] },
    generate: (builder: ViteBuilder) => Promise<void>
): Plugin => ({
    name: pluginName,
    apply: 'build',
    buildApp: {
        order: 'post',
        async handler(builder) {
            // closeBundle fires per environment (incl. plugin-rsc scan builds); 'post' buildApp runs once, after all of them
            if (options.debug) console.log(`[${label}] Generating output...`);
            await generate(builder);
            if (options.debug) {
                const details = options.outputDetails ? options.outputDetails() : [options.outDir];
                console.log(`[${label}] Output generated:`, ...details);
            }
        },
    },
});
