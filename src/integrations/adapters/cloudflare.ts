import { writeFile, mkdir, cp } from 'fs/promises';
import { join } from 'path';
import type { Plugin } from 'vite';


export interface CloudflareAdapterOptions {
    kvNamespaces?: { binding: string; id: string; preview_id?: string }[];
    d1Databases?: { binding: string; database_name: string; database_id: string }[];
    r2Buckets?: { binding: string; bucket_name: string }[];
    vars?: Record<string, string>;
    compatibilityDate?: string;
    compatibilityFlags?: string[];
    outDir?: string;
    debug?: boolean;
}

interface WranglerConfig {
    name: string;
    compatibility_date: string;
    compatibility_flags?: string[];
    pages_build_output_dir?: string;
    kv_namespaces?: CloudflareAdapterOptions['kvNamespaces'];
    d1_databases?: CloudflareAdapterOptions['d1Databases'];
    r2_buckets?: CloudflareAdapterOptions['r2Buckets'];
    vars?: Record<string, string>;
}

const WORKER_TEMPLATE = `
import { handleRequest } from './entry.ssr.js';

export default {
    async fetch(request, env, ctx) {
        try {
            const staticAsset = await env.ASSETS.fetch(request);
            if (staticAsset.status !== 404) return staticAsset;

            return await handleRequest(request, {
                env,
                ctx,
                kv: env.KV,
                d1: env.DB,
                r2: env.R2,
            });
        } catch (error) {
            console.error('[Cloudflare Worker] Error:', error);
            return new Response('Internal Server Error', {
                status: 500,
                headers: { 'Content-Type': 'text/plain' },
            });
        }
    },
};
`.trim();

export function cloudflare(options: CloudflareAdapterOptions = {}): Plugin {
    const {
        kvNamespaces = [],
        d1Databases = [],
        r2Buckets = [],
        vars = {},
        compatibilityDate = '2024-01-01',
        compatibilityFlags = [],
        outDir = 'dist',
        debug = false,
    } = options;

    return {
        name: 'hedhop-cloudflare-adapter',
        apply: 'build',

        async closeBundle() {
            debug && console.log('[Cloudflare] Generating output...');

            const outputDir = join(process.cwd(), outDir);
            const workerDir = join(outputDir, 'functions');
            await mkdir(workerDir, { recursive: true });

            await cp(join(process.cwd(), 'dist/server'), workerDir, { recursive: true });

            await writeFile(join(outputDir, '_worker.js'), WORKER_TEMPLATE);

            await cp(join(process.cwd(), 'dist/client'), outputDir, { recursive: true, force: false });



            const wranglerConfig: WranglerConfig = {
                name: 'hedhop-app',
                compatibility_date: compatibilityDate,
                pages_build_output_dir: outDir,
            };

            if (compatibilityFlags.length > 0) {
                wranglerConfig.compatibility_flags = compatibilityFlags;
            }

            if (kvNamespaces.length > 0) {
                wranglerConfig.kv_namespaces = kvNamespaces;
            }

            if (d1Databases.length > 0) {
                wranglerConfig.d1_databases = d1Databases;
            }

            if (r2Buckets.length > 0) {
                wranglerConfig.r2_buckets = r2Buckets;
            }

            if (Object.keys(vars).length > 0) {
                wranglerConfig.vars = vars;
            }

            const tomlContent = generateTOML(wranglerConfig);

            await writeFile(
                join(process.cwd(), 'wrangler.toml'),
                tomlContent
            );

            debug && console.log('[Cloudflare] Output generated:', outDir);
        },
    };
}

function generateTOML(config: WranglerConfig): string {
    const lines: string[] = [];

    lines.push(`name = "${config.name}"`);
    lines.push(`compatibility_date = "${config.compatibility_date}"`);

    if (config.pages_build_output_dir) {
        lines.push(`pages_build_output_dir = "${config.pages_build_output_dir}"`);
    }

    if (config.compatibility_flags && config.compatibility_flags.length > 0) {
        lines.push(`compatibility_flags = [${config.compatibility_flags.map(f => `"${f}"`).join(', ')}]`);
    }

    if (config.kv_namespaces && config.kv_namespaces.length > 0) {
        lines.push('');
        for (const kv of config.kv_namespaces) {
            lines.push('[[kv_namespaces]]');
            lines.push(`binding = "${kv.binding}"`);
            lines.push(`id = "${kv.id}"`);
            if (kv.preview_id) lines.push(`preview_id = "${kv.preview_id}"`);
        }
    }

    if (config.d1_databases && config.d1_databases.length > 0) {
        lines.push('');
        for (const db of config.d1_databases) {
            lines.push('[[d1_databases]]');
            lines.push(`binding = "${db.binding}"`);
            lines.push(`database_name = "${db.database_name}"`);
            lines.push(`database_id = "${db.database_id}"`);
        }
    }

    if (config.r2_buckets && config.r2_buckets.length > 0) {
        lines.push('');
        for (const bucket of config.r2_buckets) {
            lines.push('[[r2_buckets]]');
            lines.push(`binding = "${bucket.binding}"`);
            lines.push(`bucket_name = "${bucket.bucket_name}"`);
        }
    }

    if (config.vars && Object.keys(config.vars).length > 0) {
        lines.push('');
        lines.push('[vars]');
        for (const [key, value] of Object.entries(config.vars)) {
            lines.push(`${key} = "${value}"`);
        }
    }

    return lines.join('\n') + '\n';
}

export default cloudflare;
