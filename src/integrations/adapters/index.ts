import { existsSync } from 'fs';

export type Platform = 'vercel' | 'netlify' | 'cloudflare' | 'aws' | 'node' | 'docker' | 'auto';

export interface AdapterConfig {
    platform?: Platform;
    output?: string;
    serverless?: boolean;
    edge?: boolean;
}

export interface BuildOutput {
    platform: Platform;
    serverEntry: string;
    clientDir: string;
    staticDir: string;
}

export interface Adapter {
    name: string;
    build: (config: AdapterConfig) => Promise<BuildOutput>;
    config?: () => unknown;
    dockerfile?: () => string;
}

export function detectPlatform(): Platform {
    if (process.env.VERCEL) return 'vercel';
    if (process.env.NETLIFY) return 'netlify';
    if (process.env.CF_PAGES) return 'cloudflare';
    if (process.env.AWS_LAMBDA_FUNCTION_NAME) return 'aws';
    if (existsSync('vercel.json')) return 'vercel';
    if (existsSync('netlify.toml')) return 'netlify';
    if (existsSync('wrangler.toml')) return 'cloudflare';
    return 'node';
}

export const vercelAdapter = {
    name: 'vercel',
    build: async (_config: AdapterConfig): Promise<BuildOutput> => ({
        platform: 'vercel',
        serverEntry: '.vercel/output/functions/index.func',
        clientDir: '.vercel/output/static',
        staticDir: 'public',
    }),
    config: () => ({
        functions: { 'index.func': { runtime: 'nodejs20.x', memory: 1024 } },
    }),
};

export const netlifyAdapter = {
    name: 'netlify',
    build: async (_config: AdapterConfig): Promise<BuildOutput> => ({
        platform: 'netlify',
        serverEntry: '.netlify/functions-internal/server',
        clientDir: '.netlify/publish',
        staticDir: 'public',
    }),
    config: () => ({
        functions: { directory: '.netlify/functions-internal' },
        redirects: [{ from: '/*', to: '/.netlify/functions/server/:splat', status: 200 }],
    }),
};

export const cloudflareAdapter = {
    name: 'cloudflare',
    build: async (_config: AdapterConfig): Promise<BuildOutput> => ({
        platform: 'cloudflare',
        serverEntry: '_worker.js',
        clientDir: 'dist',
        staticDir: 'public',
    }),
    config: () => ({ compatibility_date: '2024-01-01', main: '_worker.js' }),
};

export const awsAdapter = {
    name: 'aws',
    build: async (_config: AdapterConfig): Promise<BuildOutput> => ({
        platform: 'aws',
        serverEntry: 'lambda/index.handler',
        clientDir: 'dist/client',
        staticDir: 'public',
    }),
    config: () => ({ runtime: 'nodejs20.x', handler: 'index.handler', memorySize: 1024, timeout: 30 }),
};

export const nodeAdapter = {
    name: 'node',
    build: async (_config: AdapterConfig): Promise<BuildOutput> => ({
        platform: 'node',
        serverEntry: 'dist/server/index.js',
        clientDir: 'dist/client',
        staticDir: 'public',
    }),
    config: () => ({ port: process.env.PORT || 3000 }),
};

const DOCKERFILE = `FROM node:20-alpine AS base
FROM base AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
COPY --from=deps /app/node_modules ./node_modules
COPY package*.json ./
EXPOSE 3000
CMD ["node", "dist/server/index.js"]`;

export const dockerAdapter = {
    name: 'docker',
    build: async (_config: AdapterConfig): Promise<BuildOutput> => ({
        platform: 'docker',
        serverEntry: 'dist/server/index.js',
        clientDir: 'dist/client',
        staticDir: 'public',
    }),
    dockerfile: () => DOCKERFILE,
};

const adapterMap = new Map<string, Adapter>([
    ['vercel', vercelAdapter],
    ['netlify', netlifyAdapter],
    ['cloudflare', cloudflareAdapter],
    ['aws', awsAdapter],
    ['node', nodeAdapter],
    ['docker', dockerAdapter],
]);

export function getAdapter(platform: Platform): Adapter {
    if (platform === 'auto') platform = detectPlatform();
    const adapter = adapterMap.get(platform);
    if (!adapter) throw new Error(`adapter not found: ${platform}`);
    return adapter;
}

export function buildAdapter(config: AdapterConfig = {}): Promise<BuildOutput> {
    return getAdapter(config.platform || 'auto').build(config);
}

export function getAdapterConfig(platform: Platform): unknown {
    return getAdapter(platform).config?.() ?? {};
}

