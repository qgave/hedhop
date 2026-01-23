import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'tsdown';
import { hasUseClientDirective } from './src/shared/utils/client-directive.ts';

const root = process.cwd();
const srcRoot = path.join(root, 'src');

const toPosix = (value: string): string => value.split(path.sep).join('/');

const walk = (dir: string): string[] => {
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
    const files: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (/\.(?:ts|tsx)$/.test(entry.name)) files.push(full);
    }
    return files;
};

const normalizeId = (id: string): string => {
    const clean = id.split('?')[0].split('\0')[0];
    if (!path.isAbsolute(clean)) return '';
    return toPosix(path.normalize(clean));
};

// Every source module with a top-level "use client" directive is a client
// boundary. The two public client-only entries are declared client-only even
// though they do not carry the directive themselves.
const clientModules = new Set(
    walk(srcRoot)
        .filter((file) => hasUseClientDirective(readFileSync(file, 'utf8')))
        .map((file) => toPosix(file))
);

const clientEntries = new Set([
    toPosix(path.join(srcRoot, 'public/components.ts')),
    toPosix(path.join(srcRoot, 'public/client.ts')),
]);

for (const entry of clientEntries) clientModules.add(entry);

export default defineConfig({
    entry: {
        index: 'src/index.ts',
        'cli/index': 'src/cli/index.ts',
        components: 'src/public/components.ts',
        client: 'src/public/client.ts',
        server: 'src/public/server.ts',
        vite: 'src/public/vite.ts',
        data: 'src/public/data.ts',
        config: 'src/public/config.ts',
        api: 'src/public/api.ts',
        'entry-runtime/rsc': 'src/entry-runtime/rsc.ts',
        'entry-runtime/ssr': 'src/entry-runtime/ssr.ts',
        'entry-runtime/client': 'src/entry-runtime/client.ts',
        'integrations/adapters/node': 'src/integrations/adapters/node.ts',
        'integrations/adapters/vercel': 'src/integrations/adapters/vercel.ts',
        'integrations/adapters/vercel-runtime': 'src/integrations/adapters/vercel-runtime.ts',
        'integrations/adapters/node-bridge': 'src/integrations/adapters/node-bridge.ts',
        'integrations/adapters/http': 'src/integrations/adapters/http.ts',
        'integrations/adapters/cloudflare': 'src/integrations/adapters/cloudflare.ts',
    },
    format: ['esm'],
    dts: {
        // Declaration maps point at ../src, which is not shipped in the
        // package. JS sourcemaps keep sourcesContent instead.
        sourcemap: false,
    },
    sourcemap: true,
    clean: true,
    treeshake: true,
    // Keep the published .js/.d.ts layout.
    fixedExtension: false,
    // Preserve tsup's non-minified output.
    minify: false,
    // package.json exports are maintained by hand.
    exports: false,
    // tsup did not apply a target transform; keep that behavior.
    target: false,
    // Required when codeSplitting groups disable includeDependenciesRecursively.
    inputOptions: {
        preserveEntrySignatures: 'allow-extension',
    },
    // Client modules are bundled on purpose; directives are re-applied per
    // emitted chunk below so the bundle keeps valid RSC client boundaries.
    suppressWarnings: ['MODULE_LEVEL_DIRECTIVE'],
    deps: {
        neverBundle: [
            'react',
            'react-dom',
            'vite',
            '@vitejs/plugin-react',
            '@vitejs/plugin-rsc',
            'path',
            'url',
            'fs',
            'node:path',
            'node:url',
            'node:fs',
            './components.js',
        ],
    },
    outputOptions: {
        codeSplitting: {
            groups: [
                {
                    name: 'client-runtime',
                    // Keep client-marked modules out of server/shared chunks so
                    // each client boundary can be marked without leaking
                    // "use client" onto server code.
                    test: (id) => {
                        const normalized = normalizeId(id);
                        return normalized !== '' && clientModules.has(normalized) && !clientEntries.has(normalized);
                    },
                    includeDependenciesRecursively: false,
                },
            ],
        },
        // Using Rolldown's banner (instead of rewriting files after build)
        // keeps directives idempotent across builds and keeps sourcemaps
        // aligned with the emitted code.
        banner: (chunk) => {
            if (!chunk.fileName.endsWith('.js')) return '';
            const ids = chunk.moduleIds.map(normalizeId);
            const facade = chunk.facadeModuleId ? normalizeId(chunk.facadeModuleId) : '';
            const isClientEntry = facade !== '' && clientEntries.has(facade);
            const isClientChunk = ids.length > 0 && ids.every((id) => id !== '' && clientModules.has(id));
            return isClientEntry || isClientChunk ? '"use client";\n' : '';
        },
    },
});
