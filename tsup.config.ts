import { defineConfig } from 'tsup';

export default defineConfig({
    entry: [
        'src/index.ts',
        'src/cli/index.ts',
        'src/components.ts',
        'src/client.ts',
        'src/server.ts',
        'src/vite.ts',
        'src/data.ts',
        'src/integrations/adapters/node.ts',
        'src/integrations/adapters/vercel.ts',
        'src/integrations/adapters/cloudflare.ts',
    ],
    format: ['esm'],
    dts: true,
    splitting: true,
    sourcemap: true,
    clean: true,
    treeshake: true,
    // Add 'use client' banner only to components entry
    esbuildOptions(options) {
        options.banner = {
            js: ''
        }
    },
    async onSuccess() {
        // Manually prepend 'use client' to dist/components.js because esbuild banner applies to everything
        const fs = await import('node:fs')
        const path = await import('node:path')
        const componentsPath = path.resolve(process.cwd(), 'dist/components.js')
        if (fs.existsSync(componentsPath)) {
            const content = fs.readFileSync(componentsPath, 'utf-8')
            fs.writeFileSync(componentsPath, '"use client";\n' + content)
        }
    },
    external: [
        'react',
        'react-dom',
        'vite',
        '@vitejs/plugin-react-swc',
        '@vitejs/plugin-rsc',
        'path',
        'url',
        'fs',
        'node:path',
        'node:url',
        'node:fs',
        './components.js'
    ],
});
