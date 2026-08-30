import { writeFile, mkdir, cp, rm, access } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import type { Plugin, ViteBuilder } from 'vite';
import {
    assertSafeOutputDir,
    createBuildAdapterPlugin,
    distDir,
    resolveBuildAdapterPaths,
} from './build.js';
import { DEFAULT_CACHE_CONTROL } from './http.js';

export interface CloudflareAdapterOptions {
    name?: string;
    kvNamespaces?: { binding: string; id: string; preview_id?: string }[];
    d1Databases?: { binding: string; database_name: string; database_id: string }[];
    r2Buckets?: { binding: string; bucket_name: string }[];
    vars?: Record<string, string>;
    compatibilityDate?: string;
    compatibilityFlags?: string[];
    outDir?: string;
    rootDir?: string;
    debug?: boolean;
    overwriteWranglerToml?: boolean;
}

interface CloudflareAssetsConfig {
    directory: string;
    binding: 'ASSETS';
}

interface WranglerConfig {
    name: string;
    main: string;
    compatibility_date: string;
    compatibility_flags?: string[];
    assets: CloudflareAssetsConfig;
    kv_namespaces?: CloudflareAdapterOptions['kvNamespaces'];
    d1_databases?: CloudflareAdapterOptions['d1Databases'];
    r2_buckets?: CloudflareAdapterOptions['r2Buckets'];
    vars?: Record<string, string>;
}

const SERVER_OUTPUT_DIR = '_hedhop';
const WORKER_FILE = 'worker.js';
const CLIENT_ASSETS_DIR = 'client';

const createWorkerTemplate = (): string => `
import handler from './${SERVER_OUTPUT_DIR}/rsc/index.js';

const plainError = (status, body) => new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': '${DEFAULT_CACHE_CONTROL}' },
});

const withDefaultCacheControl = (response) => {
    if (!response.headers.has('cache-control')) {
        response.headers.set('cache-control', '${DEFAULT_CACHE_CONTROL}');
    }
    return response;
};

export default {
    async fetch(request, env, ctx) {
        try {
            const method = request.method.toUpperCase();
            if ((method === 'GET' || method === 'HEAD') && env?.ASSETS) {
                const asset = await env.ASSETS.fetch(request);
                if (asset.status !== 404 && asset.status !== 405) return asset;
            }
            return withDefaultCacheControl(await handler(request));
        } catch (error) {
            console.error('[Hedhop Cloudflare]', error);
            return plainError(500, 'Internal Server Error');
        }
    },
};
`.trim();

interface ResolvedCloudflareOptions {
    name: string;
    kvNamespaces: NonNullable<CloudflareAdapterOptions['kvNamespaces']>;
    d1Databases: NonNullable<CloudflareAdapterOptions['d1Databases']>;
    r2Buckets: NonNullable<CloudflareAdapterOptions['r2Buckets']>;
    vars: Record<string, string>;
    compatibilityDate: string;
    compatibilityFlags: string[];
    outDir: string;
    rootDir?: string;
    debug: boolean;
    overwriteWranglerToml: boolean;
}

const resolveCloudflareOptions = (options: CloudflareAdapterOptions): ResolvedCloudflareOptions => {
    const paths = resolveBuildAdapterPaths('dist/cloudflare', options);
    return {
        name: options.name ?? 'hedhop-app',
        kvNamespaces: options.kvNamespaces ?? [],
        d1Databases: options.d1Databases ?? [],
        r2Buckets: options.r2Buckets ?? [],
        vars: options.vars ?? {},
        compatibilityDate: options.compatibilityDate ?? '2026-08-04',
        compatibilityFlags: options.compatibilityFlags ?? ['nodejs_compat'],
        overwriteWranglerToml: options.overwriteWranglerToml ?? false,
        outDir: paths.outDir,
        rootDir: options.rootDir,
        debug: paths.debug,
    };
};

const toPosix = (value: string): string => value.split('\\').join('/');

const wranglerRelativePath = (rootDir: string, target: string): string => {
    const rel = toPosix(relative(rootDir, target));
    return rel.startsWith('.') ? rel : `./${rel}`;
};

const buildWranglerConfig = (
    resolved: ResolvedCloudflareOptions,
    rootDir: string,
    outputDir: string
): WranglerConfig => {
    const config: WranglerConfig = {
        name: resolved.name,
        main: wranglerRelativePath(rootDir, join(outputDir, WORKER_FILE)),
        compatibility_date: resolved.compatibilityDate,
        compatibility_flags: resolved.compatibilityFlags,
        assets: {
            directory: wranglerRelativePath(rootDir, join(outputDir, CLIENT_ASSETS_DIR)),
            binding: 'ASSETS',
        },
    };
    if (resolved.kvNamespaces.length > 0) config.kv_namespaces = resolved.kvNamespaces;
    if (resolved.d1Databases.length > 0) config.d1_databases = resolved.d1Databases;
    if (resolved.r2Buckets.length > 0) config.r2_buckets = resolved.r2Buckets;
    if (Object.keys(resolved.vars).length > 0) config.vars = resolved.vars;
    return config;
};

const pathExists = async (filePath: string): Promise<boolean> => {
    try {
        await access(filePath);
        return true;
    } catch {
        return false;
    }
};

const copyCloudflareAssets = async (outputDir: string, rootDir: string): Promise<void> => {
    assertSafeOutputDir(outputDir, rootDir, 'Hedhop Cloudflare');
    // wipe first so removed client assets don't linger (target was validated above)
    await rm(outputDir, { recursive: true, force: true });
    await mkdir(outputDir, { recursive: true });
    await cp(distDir(rootDir, 'rsc'), join(outputDir, SERVER_OUTPUT_DIR, 'rsc'), { recursive: true });
    await cp(distDir(rootDir, 'ssr'), join(outputDir, SERVER_OUTPUT_DIR, 'ssr'), { recursive: true });
    await cp(distDir(rootDir, 'client'), join(outputDir, CLIENT_ASSETS_DIR), { recursive: true, force: true });
};

const writeCloudflareOutput = async (resolved: ResolvedCloudflareOptions, builder: ViteBuilder): Promise<void> => {
    const rootDir = resolved.rootDir ? resolve(resolved.rootDir) : resolve(builder.config.root);
    const outputDir = resolve(rootDir, resolved.outDir);
    await copyCloudflareAssets(outputDir, rootDir);
    await writeFile(join(outputDir, WORKER_FILE), createWorkerTemplate());

    const wranglerPath = join(rootDir, 'wrangler.toml');
    if (resolved.overwriteWranglerToml || !(await pathExists(wranglerPath))) {
        const wranglerConfig = buildWranglerConfig(resolved, rootDir, outputDir);
        await writeFile(wranglerPath, generateTOML(wranglerConfig));
    }
};

export const cloudflare = (options: CloudflareAdapterOptions = {}): Plugin => {
    const resolved = resolveCloudflareOptions(options);

    return createBuildAdapterPlugin(
        'hedhop-cloudflare-adapter',
        'Cloudflare',
        {
            outDir: resolved.outDir,
            rootDir: resolved.rootDir ?? process.cwd(),
            debug: resolved.debug,
        },
        (builder) => writeCloudflareOutput(resolved, builder)
    );
};

const renderSection = (header: string, entries: string[][]): string[] => {
    if (entries.length === 0) return [];
    return ['', ...entries.flatMap((entry) => [header, ...entry])];
};

const escapeTomlString = (value: string): string => {
    const escaped = value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t')
        .replace(/[\u0000-\u001f\u007f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
    return `"${escaped}"`;
};

const tomlKey = (key: string): string => (/^[A-Za-z0-9_-]+$/.test(key) ? key : escapeTomlString(key));

const renderTOMLSections = (config: WranglerConfig): string[] => {
    const kv = (config.kv_namespaces ?? []).map((item) => [
        `binding = ${escapeTomlString(item.binding)}`,
        `id = ${escapeTomlString(item.id)}`,
        ...(item.preview_id ? [`preview_id = ${escapeTomlString(item.preview_id)}`] : []),
    ]);
    const d1 = (config.d1_databases ?? []).map((item) => [
        `binding = ${escapeTomlString(item.binding)}`,
        `database_name = ${escapeTomlString(item.database_name)}`,
        `database_id = ${escapeTomlString(item.database_id)}`,
    ]);
    const r2 = (config.r2_buckets ?? []).map((item) => [
        `binding = ${escapeTomlString(item.binding)}`,
        `bucket_name = ${escapeTomlString(item.bucket_name)}`,
    ]);
    const vars = Object.entries(config.vars ?? {}).map(
        ([key, value]) => `${tomlKey(key)} = ${escapeTomlString(value)}`
    );

    return [
        '',
        '[assets]',
        `directory = ${escapeTomlString(config.assets.directory)}`,
        `binding = ${escapeTomlString(config.assets.binding)}`,
        ...renderSection('[[kv_namespaces]]', kv),
        ...renderSection('[[d1_databases]]', d1),
        ...renderSection('[[r2_buckets]]', r2),
        ...renderSection('[vars]', vars.length > 0 ? [vars] : []),
    ];
};

const generateTOML = (config: WranglerConfig): string => {
    const lines: string[] = [
        `name = ${escapeTomlString(config.name)}`,
        `main = ${escapeTomlString(config.main)}`,
        `compatibility_date = ${escapeTomlString(config.compatibility_date)}`,
    ];

    if (config.compatibility_flags && config.compatibility_flags.length > 0) {
        const flags = config.compatibility_flags.map(escapeTomlString).join(', ');
        lines.push(`compatibility_flags = [${flags}]`);
    }

    lines.push(...renderTOMLSections(config));
    return `${lines.join('\n')}\n`;
};

export default cloudflare;
