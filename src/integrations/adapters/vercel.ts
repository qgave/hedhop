import { writeFile, mkdir, cp } from 'fs/promises';
import { join } from 'path';
import type { Plugin } from 'vite';

export interface VercelAdapterOptions {
    runtime?: 'nodejs18.x' | 'nodejs20.x' | 'edge';
    regions?: string[];
    isr?: { expiration: number };
    outDir?: string;
    debug?: boolean;
}

interface VercelConfig {
    version: 3;
    routes?: VercelRoute[];
    images?: { sizes: number[]; domains: string[]; formats: string[] };
}

interface VercelRoute {
    src: string;
    dest?: string;
    headers?: Record<string, string>;
    methods?: string[];
    continue?: boolean;
    check?: boolean;
    status?: number;
    handle?: string;
}



interface FunctionConfig {
    runtime: string;
    handler: string;
    launcherType: 'Nodejs' | 'Edge';
    regions?: string[];
    memory?: number;
    maxDuration?: number;
}

const SERVERLESS_FUNCTION_TEMPLATE = `
import { handleRequest } from './entry.ssr.js';

export default async function handler(req, res) {
    try {
        const url = new URL(req.url || '/', \`https://\${req.headers.host}\`);
        const request = new Request(url, {
            method: req.method,
            headers: req.headers,
            body: req.method !== 'GET' && req.method !== 'HEAD' ? req.body : undefined,
        });

        const response = await handleRequest(request);
        res.status(response.status);
        response.headers.forEach((value, key) => res.setHeader(key, value));

        if (response.body) {
            const reader = response.body.getReader();
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                res.write(value);
            }
        }
        res.end();
    } catch (error) {
        console.error('[Vercel Handler] Error:', error);
        res.status(500).send('Internal Server Error');
    }
}
`.trim();

const EDGE_FUNCTION_TEMPLATE = `
import { handleRequest } from './entry.ssr.js';

export const config = { runtime: 'edge' };

export default async function handler(request) {
    try {
        return await handleRequest(request);
    } catch (error) {
        console.error('[Vercel Edge] Error:', error);
        return new Response('Internal Server Error', { status: 500 });
    }
}
`.trim();

export function vercel(options: VercelAdapterOptions = {}): Plugin {
    const {
        runtime = 'nodejs20.x',
        regions = ['iad1'],
        isr,
        outDir = '.vercel/output',
        debug = false,
    } = options;

    const isEdge = runtime === 'edge';

    return {
        name: 'hedhop-vercel-adapter',
        apply: 'build',

        async closeBundle() {
            debug && console.log('[Vercel] Generating output...');
            const outputDir = join(process.cwd(), outDir);

            await mkdir(join(outputDir, 'functions'), { recursive: true });
            await mkdir(join(outputDir, 'static'), { recursive: true });

            await cp(join(process.cwd(), 'dist/client'), join(outputDir, 'static'), { recursive: true });

            const functionDir = join(outputDir, 'functions/index.func');
            await mkdir(functionDir, { recursive: true });

            await cp(join(process.cwd(), 'dist/server'), functionDir, { recursive: true });

            const handlerCode = isEdge ? EDGE_FUNCTION_TEMPLATE : SERVERLESS_FUNCTION_TEMPLATE;
            await writeFile(join(functionDir, 'index.js'), handlerCode);

            const functionConfig: FunctionConfig = {
                runtime: isEdge ? 'edge' : runtime,
                handler: 'index.js',
                launcherType: isEdge ? 'Edge' : 'Nodejs',
            };

            if (isEdge && regions.length > 0) {
                functionConfig.regions = regions;
            }

            await writeFile(join(functionDir, '.vc-config.json'), JSON.stringify(functionConfig, null, 2));

            const routes: VercelRoute[] = [
                {
                    src: '^/(.*)\\.(js|css|png|jpg|jpeg|gif|svg|ico|webp|avif|woff|woff2|ttf|eot)$',
                    headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
                    continue: true,
                },
                { src: '/(.*)', dest: '/index' },
            ];

            const config: VercelConfig = { version: 3, routes };

            if (isr) {
                routes.unshift({
                    src: '/(.*)',
                    headers: { 'Cache-Control': `s-maxage=${isr.expiration}, stale-while-revalidate` },
                    continue: true,
                });
            }

            await writeFile(join(outputDir, 'config.json'), JSON.stringify(config, null, 2));

            debug && console.log('[Vercel] Output generated:', outDir, runtime);
        },
    };
}

export default vercel;
