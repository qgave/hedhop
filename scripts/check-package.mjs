#!/usr/bin/env node
// packed-tarball check: build + dist boundaries (skip with --skip-build), publint +
// arethetypeswrong on the tarball, then install it in a clean consumer without source
// aliases, typecheck every public subpath and import them at runtime

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDistBoundaries } from './check-dist-boundaries.mjs';

const loadChromium = async () => {
    try {
        const mod = await import('@playwright/test');
        return mod.chromium;
    } catch (error) {
        throw new Error(
            '[hedhop] @playwright/test is required for the packed consumer browser smoke. ' +
            'Install dependencies and run: pnpm exec playwright install chromium',
            { cause: error }
        );
    }
};

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
const DEFAULT_TIMEOUT_MS = 5 * 60_000;

const run = (command, args, options = {}) => {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    const result = spawnSync(command, args, {
        cwd: options.cwd ?? packageRoot,
        stdio: 'inherit',
        env: { ...process.env, ...options.env },
        timeout,
        windowsVerbatimArguments: options.windowsVerbatimArguments ?? false,
    });
    if (result.error) {
        if (result.error.code === 'ETIMEDOUT') {
            throw new Error(`[hedhop] command timed out after ${timeout}ms: ${command} ${args.join(' ')}`);
        }
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error(`[hedhop] command failed (${result.status ?? result.signal}): ${command} ${args.join(' ')}`);
    }
};

const resolvePackageBin = (binName, packageNames) => {
    for (const packageName of packageNames) {
        const packageJsonPath = path.join(packageRoot, 'node_modules', ...packageName.split('/'), 'package.json');
        if (!fs.existsSync(packageJsonPath)) continue;
        const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        const binField = packageJson.bin;
        const binRelative = typeof binField === 'string' ? binField : binField?.[binName];
        if (!binRelative) continue;
        const scriptPath = path.resolve(path.dirname(packageJsonPath), binRelative);
        if (fs.existsSync(scriptPath)) return scriptPath;
    }
    throw new Error(
        `[hedhop] unable to resolve local bin "${binName}" (checked: ${packageNames.join(', ')})`
    );
};

const runLocalBin = (binName, packageNames, args, options = {}) => {
    const scriptPath = resolvePackageBin(binName, packageNames);
    run(process.execPath, [scriptPath, ...args], options);
};

const quoteCmdArg = (value) => {
    if (/["\r\n\0%!]/.test(value)) {
        throw new Error(`[hedhop] refusing to pass unsafe argument to cmd.exe: ${JSON.stringify(value)}`);
    }
    return `"${value}"`;
};

const findCorepackPnpm = () => {
    const nodeDir = path.dirname(process.execPath);
    const candidates = [
        path.join(nodeDir, 'node_modules', 'corepack', 'dist', 'pnpm.js'),
        path.join(nodeDir, '..', 'lib', 'node_modules', 'corepack', 'dist', 'pnpm.js'),
    ];
    return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
};

// resolve pnpm without shell: true: npm_execpath under `pnpm run`, else Node's bundled
// corepack, else cmd.exe on Windows (args quoted; quotes/newlines/%/! rejected so cmd can't inject)
const resolvePnpmInvocation = () => {
    const execPath = process.env.npm_execpath;
    if (execPath && fs.existsSync(execPath)) {
        if (/\.(?:[cm]?js)$/i.test(execPath)) {
            return { command: process.execPath, prefixArgs: [execPath], kind: 'direct' };
        }
        if (!/\.(?:cmd|bat|ps1)$/i.test(execPath)) {
            return { command: execPath, prefixArgs: [], kind: 'direct' };
        }
    }
    if (process.platform === 'win32') {
        const corepackPnpm = findCorepackPnpm();
        if (corepackPnpm) {
            return { command: process.execPath, prefixArgs: [corepackPnpm], kind: 'direct' };
        }
        return { command: process.env.ComSpec || 'cmd.exe', prefixArgs: [], kind: 'cmd-shim' };
    }
    return { command: 'pnpm', prefixArgs: [], kind: 'direct' };
};

const pnpmInvocation = resolvePnpmInvocation();

const runPnpm = (args, options = {}) => {
    if (pnpmInvocation.kind === 'cmd-shim') {
        const commandLine = `"${['pnpm.cmd', ...args].map(quoteCmdArg).join(' ')}"`;
        run(
            pnpmInvocation.command,
            ['/d', '/v:off', '/s', '/c', commandLine],
            { ...options, windowsVerbatimArguments: true }
        );
        return;
    }
    run(pnpmInvocation.command, [...pnpmInvocation.prefixArgs, ...args], options);
};

const copyDir = (source, target) => {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        const from = path.join(source, entry.name);
        const to = path.join(target, entry.name);
        if (entry.isDirectory()) copyDir(from, to);
        else if (entry.isFile()) fs.copyFileSync(from, to);
    }
};

const waitForServer = async (base, child, logs, getChildError) => {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        const childError = getChildError?.();
        if (childError) {
            throw new Error(`[hedhop] consumer server failed to start: ${childError.message}\n${logs.join('')}`);
        }
        if (child.exitCode !== null || child.signalCode !== null) {
            throw new Error(`[hedhop] consumer server exited early (${child.exitCode ?? child.signalCode})\n${logs.join('')}`);
        }
        try {
            const response = await fetch(`${base}/about`);
            if (response.ok) return;
        } catch {
            // server not listening yet
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`[hedhop] timed out waiting for consumer server\n${logs.join('')}`);
};

const stopChild = (child) =>
    new Promise((resolve) => {
        if (
            !child ||
            child.pid === undefined ||
            child.exitCode !== null ||
            child.signalCode !== null
        ) {
            resolve();
            return;
        }
        let settled = false;
        let killTimer;
        let closeTimer;
        const finish = () => {
            if (settled) return;
            settled = true;
            if (killTimer) clearTimeout(killTimer);
            if (closeTimer) clearTimeout(closeTimer);
            resolve();
        };
        child.once('close', finish);
        child.once('error', finish);
        try {
            child.kill('SIGTERM');
        } catch {
            finish();
            return;
        }
        killTimer = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) {
                try {
                    child.kill('SIGKILL');
                } catch {
                    finish();
                }
            }
        }, 3_000);
        // Safety net: never leave cleanup hanging if 'close' is never emitted.
        closeTimer = setTimeout(finish, 10_000);
    });

const copyMinimalConsumerApp = (consumerDir) => {
    const minimalRoot = path.resolve(packageRoot, 'examples/minimal');
    copyDir(path.join(minimalRoot, 'src'), path.join(consumerDir, 'src'));
    fs.copyFileSync(path.join(minimalRoot, 'vite.config.ts'), path.join(consumerDir, 'vite.config.ts'));
    fs.copyFileSync(path.join(minimalRoot, 'hedhop.config.ts'), path.join(consumerDir, 'hedhop.config.ts'));
};

const verifyConsumerApp = async (consumerDir) => {
    runPnpm(['exec', 'hedhop', 'build'], { cwd: consumerDir });

    const port = 18_000 + Math.floor(Math.random() * 20_000);
    const base = `http://127.0.0.1:${port}`;
    const cli = path.join(consumerDir, 'node_modules/hedhop/dist/cli/index.js');
    const logs = [];
    const child = spawn(process.execPath, [cli, 'start', '--port', String(port)], {
        cwd: consumerDir,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NODE_ENV: 'production' },
    });
    let childError;
    child.on('error', (error) => {
        childError = error;
        logs.push(`[spawn error] ${error.message}\n`);
    });
    child.stdout.on('data', (chunk) => logs.push(chunk.toString()));
    child.stderr.on('data', (chunk) => logs.push(chunk.toString()));

    let browser;
    try {
        await waitForServer(base, child, logs, () => childError);

        const html = await (await fetch(`${base}/about`)).text();
        if (!html.includes('<h1>About</h1>')) {
            throw new Error('[hedhop] consumer SSR HTML did not include the About page');
        }
        const rsc = await fetch(`${base}/about.rsc`);
        if (!rsc.ok || !(rsc.headers.get('content-type') ?? '').includes('text/x-component')) {
            throw new Error(`[hedhop] consumer RSC endpoint failed (${rsc.status})`);
        }

        const chromium = await loadChromium();
        try {
            browser = await chromium.launch();
        } catch (error) {
            throw new Error(
                '[hedhop] Chromium is not installed for the packed consumer browser smoke. ' +
                'Run: pnpm exec playwright install chromium',
                { cause: error }
            );
        }
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('console', (message) => {
            if (message.type() === 'error') errors.push(message.text());
        });

        await page.goto(`${base}/about`, { waitUntil: 'networkidle' });
        await page.locator('#hedhop-route-announcer').waitFor({ state: 'attached', timeout: 15_000 });
        await page.getByRole('link', { name: 'Back to Home' }).click();
        await page.getByRole('heading', { name: 'Hedhop minimal example' }).waitFor({ timeout: 10_000 });
        if (!page.url().endsWith('/')) {
            throw new Error(`[hedhop] consumer SPA navigation did not land on / (got ${page.url()})`);
        }
        if (errors.length > 0) {
            throw new Error(`[hedhop] consumer browser errors: ${errors.join('; ')}`);
        }
        console.log(`[hedhop] packed consumer app build, SSR, RSC and hydration passed`);
    } finally {
        await browser?.close().catch(() => {});
        await stopChild(child);
    }
};

const skipBuild = process.argv.includes('--skip-build');

if (!skipBuild) {
    runPnpm(['run', 'build']);
}

const tmpRoot = path.join(packageRoot, '.tmp');
fs.rmSync(tmpRoot, { recursive: true, force: true });
fs.mkdirSync(tmpRoot, { recursive: true });

try {
    runPnpm(['pack', '--pack-destination', tmpRoot]);
    const tarballs = fs.readdirSync(tmpRoot).filter((file) => file.endsWith('.tgz'));
    const expectedTarball = `hedhop-${pkg.version}.tgz`;
    if (!tarballs.includes(expectedTarball)) {
        throw new Error(`[hedhop] expected packed tarball ${expectedTarball}, found: ${tarballs.join(', ') || '(none)'}`);
    }
    const tarball = path.join(tmpRoot, expectedTarball);

    runLocalBin('publint', ['publint'], [tarball, '--strict']);
    runLocalBin('attw', ['@arethetypeswrong/cli'], [tarball, '--profile', 'esm-only']);

    const consumerFixture = path.join(packageRoot, 'tests', 'pack', 'consumer');
    const consumerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-consumer-'));
    try {
        copyDir(consumerFixture, consumerDir);
        copyMinimalConsumerApp(consumerDir);
        fs.copyFileSync(tarball, path.join(consumerDir, 'hedhop.tgz'));

        runPnpm(['install', '--ignore-scripts', '--no-frozen-lockfile', '--prefer-offline', '--reporter=append-only'], {
            cwd: consumerDir,
        });
        runPnpm(['exec', 'tsc', '--noEmit'], { cwd: consumerDir });
        runPnpm(['exec', 'tsc', '-p', 'tsconfig.nodenext.json'], { cwd: consumerDir });
        run(process.execPath, ['scripts/verify-imports.mjs'], { cwd: consumerDir });

        const installedPackage = fs.realpathSync(path.join(consumerDir, 'node_modules', 'hedhop'));
        if (fs.existsSync(path.join(installedPackage, 'src'))) {
            throw new Error('[hedhop] packed tarball unexpectedly ships src/');
        }
        checkDistBoundaries(path.join(installedPackage, 'dist'));
        await verifyConsumerApp(consumerDir);
        console.log(`[hedhop] packed consumer verification passed for ${pkg.name}@${pkg.version}`);
    } finally {
        fs.rmSync(consumerDir, { recursive: true, force: true });
    }
} finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
}
