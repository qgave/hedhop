#!/usr/bin/env node
// checks the published dist/ keeps valid RSC client boundaries and ships no
// declaration maps pointing at unshipped source; runs after tsdown and on the
// installed package in the packed-tarball check

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasUseClientDirective } from '../src/shared/utils/client-directive.ts';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ROOT_CLIENT_EXPORTS = [
    'Link',
    'Image',
    'Island',
    'ErrorBoundary',
    'AsyncErrorBoundary',
    'RouteErrorBoundary',
    'navigate',
    'prefetch',
    'onNavigate',
    'isReady',
    'getNavigationState',
    'onNavigationStateChange',
    'useNavigationState',
    'useParams',
    'usePathname',
    'usePendingNavigation',
    'usePageView',
    'useNavigationTiming',
    'usePreloadLinks',
    'registerHydrationStrategy',
];

const COMPONENT_CLIENT_EXPORTS = [
    'Link',
    'Image',
    'Island',
    'ErrorBoundary',
    'AsyncErrorBoundary',
    'RouteErrorBoundary',
];

const CLIENT_EXPORT_CHECKS = [
    { entry: 'index.js', names: ROOT_CLIENT_EXPORTS, label: 'root entry' },
    { entry: 'components.js', names: COMPONENT_CLIENT_EXPORTS, label: 'components entry' },
    { entry: 'client.js', names: ['navigate', 'useParams', 'usePathname', 'initNavigation'], label: 'client entry' },
];

const REQUIRED_ENTRIES = [
    'index.js',
    'client.js',
    'components.js',
    'server.js',
    'vite.js',
    'data.js',
    'config.js',
    'api.js',
    'cli/index.js',
    'entry-runtime/rsc.js',
    'entry-runtime/ssr.js',
    'entry-runtime/client.js',
    'integrations/adapters/node.js',
    'integrations/adapters/vercel.js',
    'integrations/adapters/vercel-runtime.js',
    'integrations/adapters/node-bridge.js',
    'integrations/adapters/http.js',
    'integrations/adapters/cloudflare.js',
];

const toPosix = (value) => value.split(path.sep).join('/');

const walkFiles = (dir) => {
    if (!fs.existsSync(dir)) return [];
    const files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walkFiles(full));
        else files.push(full);
    }
    return files;
};

const parseSpecifiers = (raw) => {
    const specs = [];
    for (const part of raw.split(',')) {
        const cleaned = part.trim().replace(/^type\s+/, '');
        const match = cleaned.match(/^(\S+)(?:\s+as\s+(\S+))?$/);
        if (!match) continue;
        specs.push({ imported: match[1], exported: match[2] ?? match[1] });
    }
    return specs;
};

const resolveRelative = (fromFile, specifier) => {
    if (!specifier.startsWith('.')) return null;
    const resolved = path.resolve(path.dirname(fromFile), specifier);
    return toPosix(path.normalize(resolved));
};

const parseImports = (file, content) => {
    const imports = new Map();
    const importRe = /import\s+(?:type\s+)?(?:(\w+)\s*,?\s*)?(?:\*\s+as\s+(\w+)|\{([^}]*)\})?\s+from\s+["']([^"']+)["']/g;
    let match;
    while ((match = importRe.exec(content))) {
        const target = resolveRelative(file, match[4]);
        if (match[1]) imports.set(match[1], { file: target, imported: 'default' });
        if (match[2]) imports.set(match[2], { file: target, imported: '*' });
        for (const spec of parseSpecifiers(match[3] ?? '')) {
            imports.set(spec.exported, { file: target, imported: spec.imported });
        }
    }
    return imports;
};

const recordExportBlock = (match, file, result) => {
    if (match[1] !== undefined) {
        const from = match[2] ? resolveRelative(file, match[2]) : null;
        for (const spec of parseSpecifiers(match[1])) {
            if (!match[2]) {
                result.localExports.set(spec.exported, spec.imported);
            } else if (from) {
                result.directExports.set(spec.exported, { file: from, imported: spec.imported });
            } else {
                result.externalExports.add(spec.exported);
            }
        }
        return;
    }

    const from = match[4] ? resolveRelative(file, match[4]) : null;
    if (!from) {
        if (match[3]) result.externalExports.add(match[3]);
        return;
    }
    if (match[3]) result.directExports.set(match[3], { file: from, imported: '*' });
    else result.starExports.push(from);
};

const parseExports = (file, content) => {
    const result = {
        localExports: new Map(),
        directExports: new Map(),
        starExports: [],
        externalExports: new Set(),
    };
    const exportRe = /export\s+(?:\{([^}]*)\}\s*(?:from\s+["']([^"']+)["'])?|\*\s*(?:as\s+(\w+)\s*)?from\s+["']([^"']+)["'])/g;
    let match;
    while ((match = exportRe.exec(content))) {
        recordExportBlock(match, file, result);
    }
    return result;
};

const parseModule = (file, content) => ({
    file,
    content,
    imports: parseImports(file, content),
    ...parseExports(file, content),
});

const createResolver = (modules) => {
    const resolveExport = (file, name, seen = new Set()) => {
        const key = `${file}#${name}`;
        if (seen.has(key)) return null;
        seen.add(key);

        const mod = modules.get(toPosix(file));
        if (!mod) return null;
        if (hasUseClientDirective(mod.content)) return mod.file;

        if (mod.directExports.has(name)) {
            const target = mod.directExports.get(name);
            return resolveExport(target.file, target.imported, seen);
        }

        if (mod.localExports.has(name)) {
            const imported = mod.imports.get(mod.localExports.get(name));
            return imported?.file ? resolveExport(imported.file, imported.imported, seen) : null;
        }

        for (const star of mod.starExports) {
            const found = resolveExport(star, name, seen);
            if (found) return found;
        }
        return null;
    };

    return resolveExport;
};

const loadJsModules = (resolvedDist, jsFiles, errors) => {
    const modules = new Map();
    const markedFiles = new Map();

    for (const file of jsFiles) {
        const content = fs.readFileSync(file, 'utf8');
        const key = toPosix(file);
        modules.set(key, parseModule(file, content));
        const marked = hasUseClientDirective(content);
        markedFiles.set(key, marked);

        const rel = toPosix(path.relative(resolvedDist, file));
        const mapPath = `${file}.map`;
        if (fs.existsSync(mapPath)) checkSourceMap(rel, mapPath, marked, errors);
    }

    return { modules, markedFiles };
};

const checkSourceMap = (rel, mapPath, marked, errors) => {
    if (marked) return;
    try {
        const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
        const contents = Array.isArray(map.sourcesContent) ? map.sourcesContent : [];
        const clientSource = contents.find((source) => typeof source === 'string' && hasUseClientDirective(source));
        if (clientSource) {
            errors.push(`${rel}: bundles client-marked source but is missing the "use client" directive`);
        }
    } catch (error) {
        errors.push(`${rel}.map: unable to parse source map (${error instanceof Error ? error.message : String(error)})`);
    }
};

const reportMissingEntry = (errors, missingEntries, entry, message) => {
    if (missingEntries.has(entry)) return;
    missingEntries.add(entry);
    errors.push(message);
};

const checkClientEntries = (resolvedDist, markedFiles, errors, missingEntries) => {
    for (const entry of ['components.js', 'client.js']) {
        const file = path.join(resolvedDist, entry);
        if (!fs.existsSync(file)) {
            reportMissingEntry(errors, missingEntries, entry, `${entry}: missing public client entry`);
        } else if (!markedFiles.get(toPosix(file))) {
            errors.push(`${entry}: client entry must start with "use client"`);
        }
    }
};

const checkRequiredEntries = (resolvedDist, errors, missingEntries) => {
    for (const entry of REQUIRED_ENTRIES) {
        if (fs.existsSync(path.join(resolvedDist, entry))) continue;
        reportMissingEntry(errors, missingEntries, entry, `${entry}: missing required dist entry`);
    }
};

const checkDeclarationMaps = (resolvedDist, allFiles, errors) => {
    const declarationMaps = allFiles
        .map((file) => toPosix(path.relative(resolvedDist, file)))
        .filter((rel) => rel.endsWith('.d.ts.map'));
    if (declarationMaps.length > 0) {
        errors.push(`dist ships declaration maps that reference unshipped src/: ${declarationMaps.join(', ')}`);
    }
};

const checkExports = (resolvedDist, resolveExport, check, errors, missingEntries) => {
    const file = path.join(resolvedDist, check.entry);
    if (!fs.existsSync(file)) {
        reportMissingEntry(errors, missingEntries, check.entry, `${check.entry}: missing public entry (${check.label})`);
        return;
    }
    for (const name of check.names) {
        if (!resolveExport(file, name)) {
            errors.push(`${check.entry}: client export "${name}" (${check.label}) does not resolve through a "use client" module`);
        }
    }
};

export function checkDistBoundaries(distDir) {
    const resolvedDist = path.resolve(distDir);
    if (!fs.existsSync(resolvedDist)) {
        throw new Error(`[hedhop] dist directory not found: ${resolvedDist}`);
    }

    const errors = [];
    const missingEntries = new Set();
    const allFiles = walkFiles(resolvedDist);
    const jsFiles = allFiles.filter((file) => file.endsWith('.js'));
    const { modules, markedFiles } = loadJsModules(resolvedDist, jsFiles, errors);

    checkClientEntries(resolvedDist, markedFiles, errors, missingEntries);
    checkDeclarationMaps(resolvedDist, allFiles, errors);

    const resolveExport = createResolver(modules);
    for (const check of CLIENT_EXPORT_CHECKS) {
        checkExports(resolvedDist, resolveExport, check, errors, missingEntries);
    }
    checkRequiredEntries(resolvedDist, errors, missingEntries);

    if (errors.length > 0) {
        throw new Error(`[hedhop] dist boundary check failed:\n${errors.map((error) => `  - ${error}`).join('\n')}`);
    }

    return { distDir: resolvedDist, jsFiles: jsFiles.length };
}

export const resolveDistArgument = (argv, defaultDist) => {
    const args = argv.slice(2);
    const distIndex = args.findIndex((arg) => arg === '--dist' || arg.startsWith('--dist='));
    if (distIndex === -1) {
        const positional = args.find((arg) => !arg.startsWith('-'));
        return path.resolve(positional ?? defaultDist);
    }
    const token = args[distIndex];
    if (token.startsWith('--dist=')) {
        const value = token.slice('--dist='.length);
        if (!value) throw new Error('[hedhop] --dist requires a directory argument');
        return path.resolve(value);
    }
    const value = args[distIndex + 1];
    if (!value || value.startsWith('-')) {
        throw new Error('[hedhop] --dist requires a directory argument (e.g. --dist dist)');
    }
    return path.resolve(value);
};

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
    try {
        const distDir = resolveDistArgument(process.argv, path.join(packageRoot, 'dist'));
        checkDistBoundaries(distDir);
        console.log('[hedhop] dist boundary check passed');
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    }
}
