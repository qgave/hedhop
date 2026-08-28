import { copyFile, lstat, mkdir, readlink, stat, symlink, writeFile, cp, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin, ViteBuilder } from 'vite';
import { nodeFileTrace } from '@vercel/nft';
import {
    assertSafeOutputDir,
    createBuildAdapterPlugin,
    distDir,
    resolveBuildAdapterPaths,
} from './build.js';
import {
    HASHED_ASSET_SRC,
    IMMUTABLE_ASSET_CACHE_CONTROL,
} from './http.js';
import { writeRuntimeModules } from './runtime-copy.js';
import { VERCEL_RUNTIME_MODULES } from './vercel-runtime.js';

export interface VercelAdapterOptions {
    runtime?: 'nodejs22.x' | 'nodejs24.x' | 'nodejs26.x';
    regions?: string[];
    /** Opt-in shared caching for public document routes; the adapter can't tell which pages are auth-gated. */
    isr?: { expiration: number; staleWhileRevalidate?: number };
    outDir?: string;
    rootDir?: string;
    debug?: boolean;
}

interface VercelConfig {
    version: 3;
    routes?: VercelRoute[];
}

interface VercelRoute {
    src?: string;
    dest?: string;
    headers?: Record<string, string>;
    methods?: string[];
    continue?: boolean;
    handle?: 'filesystem';
}

interface FunctionConfig {
    runtime: string;
    handler: string;
    launcherType: 'Nodejs';
    regions?: string[];
    supportsResponseStreaming: boolean;
}

const createServerlessFunctionTemplate = (): string => `
import handler from './rsc/index.js';
import { createVercelHandler } from './hedhop/vercel-runtime.js';

export default createVercelHandler(handler);
`.trim();

interface ResolvedVercelOptions {
    runtime: NonNullable<VercelAdapterOptions['runtime']>;
    regions: string[];
    isr?: VercelAdapterOptions['isr'];
    outDir: string;
    rootDir?: string;
    debug: boolean;
}

const resolveVercelOptions = (options: VercelAdapterOptions): ResolvedVercelOptions => {
    const defaults = resolveBuildAdapterPaths('.vercel/output', options);
    return {
        runtime: options.runtime ?? 'nodejs24.x',
        regions: options.regions ?? ['iad1'],
        isr: options.isr,
        outDir: defaults.outDir,
        rootDir: options.rootDir,
        debug: defaults.debug,
    };
};

const createFunctionConfig = (
    runtime: ResolvedVercelOptions['runtime'],
    regions: string[]
): FunctionConfig => {
    const config: FunctionConfig = {
        runtime,
        handler: 'index.js',
        launcherType: 'Nodejs',
        supportsResponseStreaming: true,
    };
    if (regions.length > 0) config.regions = regions;
    return config;
};

// never share-cache API, internal, RSC payload, or static asset paths
const ISR_DOCUMENT_SRC = '^/(?!api(?:/|$)|_|assets/|\\.well-known/)(?!.*\\.rsc$)(?!.*\\.[A-Za-z0-9]+$).*$';

const createVercelRoutes = (isr: VercelAdapterOptions['isr']): VercelRoute[] => {
    const routes: VercelRoute[] = [];
    if (isr) {
        const staleWhileRevalidate = isr.staleWhileRevalidate ?? Math.min(60, isr.expiration);
        routes.push({
            src: ISR_DOCUMENT_SRC,
            methods: ['GET', 'HEAD'],
            headers: {
                'Cache-Control': `s-maxage=${isr.expiration}, stale-while-revalidate=${staleWhileRevalidate}`,
            },
            continue: true,
        });
    }
    routes.push(
        {
            src: HASHED_ASSET_SRC,
            methods: ['GET', 'HEAD'],
            headers: { 'Cache-Control': IMMUTABLE_ASSET_CACHE_CONTROL },
            continue: true,
        },
        { handle: 'filesystem' },
        { src: '/(.*)', dest: '/index' }
    );
    return routes;
};

const toPosix = (value: string): string => value.split('\\').join('/');

const copyTracedEntry = async (
    rootDir: string,
    functionDir: string,
    file: string
): Promise<boolean> => {
    const source = join(rootDir, file);
    const info = await lstat(source).catch(() => null);
    if (!info || !info.isSymbolicLink()) {
        if (info?.isFile()) {
            const target = join(functionDir, file);
            await mkdir(dirname(target), { recursive: true });
            await copyFile(source, target);
        }
        return false;
    }
    return true;
};

const materializeTracedSymlink = async (
    rootDir: string,
    functionDir: string,
    file: string
): Promise<void> => {
    const source = join(rootDir, file);
    const target = join(functionDir, file);
    const rawLink = await readlink(source);
    const resolvedTarget = resolve(dirname(source), rawLink);
    const relativeTarget = relative(rootDir, resolvedTarget);
    if (relativeTarget.startsWith('..') || isAbsolute(relativeTarget)) return;

    const destTarget = join(functionDir, relativeTarget);
    if (!await stat(destTarget).catch(() => null)) {
        await cp(source, destTarget, { recursive: true, dereference: true, force: true });
    }
    await mkdir(dirname(target), { recursive: true });
    if (await lstat(target).catch(() => null)) return;
    try {
        if (process.platform === 'win32') {
            await symlink(destTarget, target, 'junction');
        } else {
            await symlink(relative(dirname(target), destTarget), target);
        }
    } catch {
        // some filesystems don't allow symlinks; fall back to a real copy
        await cp(source, target, { recursive: true, dereference: true, force: true });
    }
};

/** Copies only the traced runtime deps into .func; Vercel mounts it as-is and never runs install. */
const traceAndCopyRuntimeDependencies = async (
    rootDir: string,
    outputDir: string,
    functionDir: string
): Promise<void> => {
    const entry = join(functionDir, 'index.js');
    const { fileList } = await nodeFileTrace([entry], {
        base: rootDir,
        processCwd: rootDir,
    });

    const relativeOutputDir = toPosix(relative(rootDir, outputDir));
    const relativeFunctionDir = toPosix(relative(rootDir, functionDir));
    const symlinks: string[] = [];

    for (const file of fileList) {
        const normalized = toPosix(file);
        if (normalized === relativeFunctionDir || normalized.startsWith(`${relativeFunctionDir}/`)) {
            continue;
        }
        if (relativeOutputDir && (
            normalized === relativeOutputDir ||
            normalized.startsWith(`${relativeOutputDir}/`)
        )) {
            continue;
        }
        const isSymlink = await copyTracedEntry(rootDir, functionDir, file);
        if (isSymlink) symlinks.push(file);
    }
    for (const file of symlinks) {
        await materializeTracedSymlink(rootDir, functionDir, file);
    }
};

const copyVercelAssets = async (outputDir: string, functionDir: string, rootDir: string): Promise<void> => {
    await rm(functionDir, { recursive: true, force: true });
    await mkdir(functionDir, { recursive: true });
    await rm(join(outputDir, 'static'), { recursive: true, force: true });
    await mkdir(join(outputDir, 'static'), { recursive: true });

    await cp(distDir(rootDir, 'client'), join(outputDir, 'static'), { recursive: true });
    await cp(distDir(rootDir, 'rsc'), join(functionDir, 'rsc'), { recursive: true });
    await cp(distDir(rootDir, 'ssr'), join(functionDir, 'ssr'), { recursive: true });
};

const writeVercelRuntime = (functionDir: string): Promise<void> =>
    writeRuntimeModules({
        sourceDir: dirname(fileURLToPath(import.meta.url)),
        targetDir: join(functionDir, 'hedhop'),
        modules: VERCEL_RUNTIME_MODULES,
    });

const writeVercelConfig = async (
    outputDir: string,
    functionDir: string,
    resolved: ResolvedVercelOptions
): Promise<void> => {
    await writeFile(join(functionDir, 'index.js'), createServerlessFunctionTemplate());
    await writeVercelRuntime(functionDir);
    await writeFile(join(functionDir, 'package.json'), JSON.stringify({ type: 'module' }, null, 2));
    const functionConfig = createFunctionConfig(resolved.runtime, resolved.regions);
    await writeFile(join(functionDir, '.vc-config.json'), JSON.stringify(functionConfig, null, 2));

    const routes = createVercelRoutes(resolved.isr);
    await writeFile(
        join(outputDir, 'config.json'),
        JSON.stringify({ version: 3, routes } satisfies VercelConfig, null, 2)
    );
};

const writeVercelOutput = async (resolved: ResolvedVercelOptions, builder: ViteBuilder): Promise<void> => {
    const rootDir = resolved.rootDir ? resolve(resolved.rootDir) : resolve(builder.config.root);
    const outputDir = resolve(rootDir, resolved.outDir);
    assertSafeOutputDir(outputDir, rootDir, 'Hedhop Vercel');
    const functionDir = join(outputDir, 'functions/index.func');
    await copyVercelAssets(outputDir, functionDir, rootDir);
    await writeVercelConfig(outputDir, functionDir, resolved);
    await traceAndCopyRuntimeDependencies(rootDir, outputDir, functionDir);
};

export const vercel = (options: VercelAdapterOptions = {}): Plugin => {
    const resolved = resolveVercelOptions(options);

    return createBuildAdapterPlugin(
        'hedhop-vercel-adapter',
        'Vercel',
        {
            outDir: resolved.outDir,
            rootDir: resolved.rootDir ?? process.cwd(),
            debug: resolved.debug,
            outputDetails: () => [resolved.outDir, resolved.runtime],
        },
        (builder) => writeVercelOutput(resolved, builder)
    );
};

export default vercel;
