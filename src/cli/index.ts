#!/usr/bin/env node

import cac from 'cac';
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { VERSION } from '../shared/constants/index.js';
import {
    loadHedhopConfig,
    loadRuntimeConfig,
    type Hedhop,
} from '../config/load.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

export type StartCliOptions = {
    port?: string | number;
    hostname?: string;
    host?: string;
    debug?: boolean;
    trustProxy?: boolean;
};

type NodeAdapterModule = {
    createNodeServer: (options: Record<string, unknown>) => {
        listen: () => Promise<unknown>;
    };
};

export type CliDependencies = {
    cwd: string;
    argv: string[];
    env: NodeJS.ProcessEnv;
    stdout: (...args: unknown[]) => void;
    stderr: (...args: unknown[]) => void;
    exit: (code?: number) => void;
    spawnVite: (args: string[]) => void;
    loadRuntimeConfig: (root: string, mode?: string) => Promise<Hedhop>;
    loadHedhopConfig: (root: string, command: 'build' | 'serve', mode: string) => Promise<Hedhop>;
    importNodeAdapter: () => Promise<NodeAdapterModule>;
    existsSync: (target: string) => boolean;
    packageVersion: (name: string) => string;
};

const defaultPackageVersion = (name: string): string => {
    try {
        const pkg = require(`${name}/package.json`) as { version?: string };
        return pkg.version ?? 'unknown';
    } catch {
        return 'not installed';
    }
};

export const parsePort = (value: string | number | undefined, fallback: number): number | null => {
    if (value === undefined) return fallback;
    const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        return null;
    }
    if (typeof value === 'string' && String(parsed) !== value.trim()) return null;
    return parsed;
};

const createDefaultDependencies = (): CliDependencies => {
    const cwd = process.cwd();
    const adapterUrl = pathToFileURL(path.resolve(__dirname, '../integrations/adapters/node.js')).href;

    const spawnVite = (args: string[]): void => {
        let viteBin: string;
        try {
            const vitePkg = require.resolve('vite/package.json');
            viteBin = path.join(path.dirname(vitePkg), 'bin', 'vite.js');
        } catch {
            console.error('\nCould not resolve Vite. Install it in your project: pnpm add -D vite\n');
            process.exit(1);
        }

        const proc = spawn(process.execPath, [viteBin, ...args], {
            cwd,
            stdio: 'inherit',
            env: { ...process.env },
        });
        proc.on('close', (code) => process.exit(code ?? 0));
    };

    return {
        cwd,
        argv: process.argv,
        env: process.env,
        stdout: (...args) => console.log(...args),
        stderr: (...args) => console.error(...args),
        exit: (code = 0) => process.exit(code),
        spawnVite,
        loadRuntimeConfig,
        loadHedhopConfig,
        importNodeAdapter: () => import(adapterUrl) as Promise<NodeAdapterModule>,
        existsSync,
        packageVersion: defaultPackageVersion,
    };
};

export const createHedhopCli = (overrides: Partial<CliDependencies> = {}) => {
    const deps: CliDependencies = {
        ...createDefaultDependencies(),
        ...overrides,
    };
    const cli = cac('hedhop');

    const startServer = async (options: StartCliOptions) => {
        deps.env.NODE_ENV = 'production';

        const config = await deps.loadRuntimeConfig(deps.cwd, 'production');
        const port = parsePort(options.port, config.server.port);
        if (port === null) {
            deps.stderr(`\nInvalid port: "${options.port}". Expected an integer between 0 and 65535.\n`);
            deps.exit(1);
            return;
        }
        const hostname = options.hostname || options.host || config.server.host;
        const debug = Boolean(options.debug) || Boolean(config.debug);

        const { createNodeServer } = await deps.importNodeAdapter();
        const { listen } = createNodeServer({
            port,
            hostname,
            debug,
            rootDir: deps.cwd,
            serverDir: 'dist/rsc',
            staticDir: 'dist/client',
            cspMode: config.security.csp,
            allowedOrigins: config.security.allowedOrigins,
            trustSameSite: config.security.trustSameSite,
            exemptPaths: config.security.exemptPaths,
            trustProxy: options.trustProxy ?? config.server.trustProxy,
            maxBodySize: config.server.maxBodySize,
        });

        try {
            await listen();
        } catch (error) {
            const code = error instanceof Error && 'code' in error
                ? (error as NodeJS.ErrnoException).code
                : undefined;
            if (code === 'EADDRINUSE') {
                deps.stderr(`\nPort ${port} is already in use.`);
                deps.stderr(`   Try using a different port: --port ${port + 1}\n`);
                deps.exit(1);
                return;
            }
            throw error;
        }
    };

    cli.command('dev', 'Start development server')
        .allowUnknownOptions()
        .action(() => {
            deps.env.NODE_ENV = 'development';
            deps.spawnVite(deps.argv.slice(3));
        });

    cli.command('build', 'Build for production')
        .allowUnknownOptions()
        .action(() => {
            deps.env.NODE_ENV = 'production';
            deps.spawnVite(['build', ...deps.argv.slice(3)]);
        });

    const registerServerOptions = (command: ReturnType<typeof cli.command>) => command
        .option('-p, --port <port>', 'Port to listen on')
        .option('-H, --hostname <hostname>', 'Hostname to listen on')
        .option('--host <hostname>', 'Alias for --hostname')
        .option('-d, --debug', 'Enable debug mode', { default: false })
        .option('--trust-proxy', 'Trust X-Forwarded-Proto from a trusted proxy');

    registerServerOptions(cli.command('start', 'Start production server'))
        .action(startServer);

    registerServerOptions(cli.command('preview', 'Preview the production build'))
        .action(startServer);

    cli.command('check', 'Validate the project configuration')
        .option('--json', 'Print machine-readable output', { default: false })
        .action(async (options) => {
            const config = await deps.loadHedhopConfig(deps.cwd, 'build', 'production');
            const required = ['src/app.tsx', 'src/pages'];
            const missing = required.filter((entry) => !deps.existsSync(path.join(deps.cwd, entry)));
            const report = {
                ok: missing.length === 0,
                cwd: deps.cwd,
                hedhop: VERSION,
                node: process.version,
                vite: deps.packageVersion('vite'),
                react: deps.packageVersion('react'),
                config,
                missing,
            };

            if (options.json) {
                deps.stdout(JSON.stringify(report, null, 2));
            } else {
                deps.stdout(`Hedhop ${VERSION} - Node ${process.version} - Vite ${report.vite} - React ${report.react}`);
                deps.stdout(`Config: ${JSON.stringify(config, null, 2)}`);
                if (missing.length === 0) {
                    deps.stdout('Project structure looks valid');
                } else {
                    deps.stderr(`Missing: ${missing.join(', ')}`);
                }
            }

            if (!report.ok) deps.exit(1);
        });

    cli.command('info', 'Print project and framework information')
        .action(async () => {
            const config = await deps.loadHedhopConfig(deps.cwd, 'build', 'production');
            const info = {
                cwd: deps.cwd,
                hedhop: VERSION,
                node: process.version,
                vite: deps.packageVersion('vite'),
                react: deps.packageVersion('react'),
                config,
            };

            deps.stdout(JSON.stringify(info, null, 2));
        });

    cli.help();
    cli.version(VERSION);
    return cli;
};

const normalizeFileUrl = (filePath: string): string => {
    let resolved = path.resolve(filePath);
    try {
        resolved = realpathSync(resolved);
    } catch {
        // keep the resolved path when realpath fails
    }
    const url = pathToFileURL(resolved).href;
    return process.platform === 'win32' ? url.toLowerCase() : url;
};

const isDirectRun = (): boolean => {
    const entry = process.argv[1];
    if (!entry) return false;
    let currentPath: string;
    try {
        currentPath = fileURLToPath(import.meta.url);
    } catch {
        return false;
    }
    return normalizeFileUrl(currentPath) === normalizeFileUrl(entry);
};

if (isDirectRun()) {
    createHedhopCli().parse();
}
