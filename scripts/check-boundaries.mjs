#!/usr/bin/env node
// structural guardrails for framework source:
//   1. entries/ uses only public `hedhop/*` or private `#entry-runtime/*` imports (no relative src/dist)
//   2. legacy top-level folders stay gone

import { init, parse } from 'es-module-lexer/minimal';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir) {
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
    }
    return out;
}

export async function importsOf(file) {
    await init();
    const text = fs.readFileSync(file, 'utf8');
    const [imports] = parse(text);
    const specs = [];
    for (const record of imports) {
        if (typeof record.n === 'string' && record.n.length > 0) specs.push(record.n);
    }
    return specs;
}

export async function checkBoundaries(rootDir = packageRoot) {
    await init();
    const root = path.resolve(rootDir);
    const src = path.join(root, 'src');
    const entries = path.join(root, 'entries');
    const errors = [];

    // 1. entries use public or private entry-runtime surface only
    const ENTRY_RUNTIME_IMPORT = /^#entry-runtime\/(rsc|ssr|client)$/;
    for (const file of walk(entries)) {
        const rel = path.relative(root, file);
        for (const spec of await importsOf(file)) {
            if (spec.startsWith('.')) {
                errors.push(`${rel}: relative import "${spec}" (use hedhop/* or #entry-runtime/* instead)`);
            } else if (spec === 'dist' || spec.startsWith('dist/')) {
                errors.push(`${rel}: imports build output "${spec}"`);
            } else if (spec.startsWith('#') && !ENTRY_RUNTIME_IMPORT.test(spec)) {
                errors.push(`${rel}: private import "${spec}" is not an allowed #entry-runtime/* entrypoint`);
            }
        }
    }

    // 2. legacy folders
    for (const legacy of ['api', 'engine', 'runtime', 'features', 'internal']) {
        if (fs.existsSync(path.join(src, legacy))) {
            errors.push(`src/${legacy}/ still exists (legacy structure)`);
        }
    }

    return errors;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
    const errors = await checkBoundaries();
    if (errors.length > 0) {
        console.error('[hedhop] boundary check failed:\n');
        for (const error of errors) console.error(`  - ${error}`);
        process.exit(1);
    }
    console.log('[hedhop] boundary check passed');
}
