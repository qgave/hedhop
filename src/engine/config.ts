import { z } from 'zod'
import path from 'node:path'
import type { UserConfig as ViteConfig } from 'vite'
import type { HedhopPlugin } from '../features/plugin/types'

const routeSchema: z.ZodTypeAny = z.object({
    path: z.string().optional(),
    page: z.string().optional(),
    mount: z.string().optional(),
    layout: z.string().optional(),
    children: z.lazy(() => z.array(routeSchema)).optional(),
    middleware: z.array(z.unknown()).optional(),
}).passthrough()

export const hedhopSchema = z.object({
    render: z.object({
        mode: z.enum(['ssr', 'ssg', 'spa']).default('ssr'),
        islands: z.boolean().optional(),
    }).optional(),


    routing: z.object({
        trailingSlash: z.union([
            z.boolean(),
            z.enum(['remove', 'add', 'preserve'])
        ]).optional(),
    }).optional(),
    router: z.object({
        routes: z.array(routeSchema),
        notFound: z.string().optional(),
        error: z.string().optional(),
        debug: z.boolean().optional(),
    }).optional(),
    streaming: z.boolean().optional(),
    hmr: z.boolean().optional(),
    plugins: z.array(
        z.object({ name: z.string() }).passthrough()
    ).optional(),
    vite: z.record(z.string(), z.unknown()).optional(),
    debug: z.boolean().optional(),
})

export type HedhopConfig = z.infer<typeof hedhopSchema>
export type Env = {
    mode: string
    command: 'build' | 'serve'
    root?: string
}



export function defaults({ mode, root = process.cwd() }: Env): HedhopConfig {
    const dev = mode !== 'production'
    const outDir = path.resolve(root, 'dist')

    return {
        render: { mode: 'ssr', islands: true },

        streaming: true,
        hmr: dev,
        debug: dev,
        routing: { trailingSlash: false },
    }
}

export function parseConfig(config: unknown) {
    const result = hedhopSchema.safeParse(config)
    if (result.success) return result.data

    const errors = result.error.issues.map((issue) => {
        const path = issue.path.join('.')
        return `  -> ${path || '(root)'}: ${issue.message}`
    })

    const message = `[HedhopConfig] Configuration Error:\n${errors.join('\n')}`
    throw new Error(message)
}
