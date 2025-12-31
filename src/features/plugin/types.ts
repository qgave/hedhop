import type { ViteDevServer } from 'vite'

export interface PluginContext {
    mode: string
    command: 'build' | 'serve'
    root: string
}

export interface TransformResult {
    code: string
    map?: string | null
}

export interface HedhopPlugin {
    name: string
    enforce?: 'pre' | 'post'
    setup?(ctx: PluginContext): void | Promise<void>
    configResolved?(ctx: PluginContext): void | Promise<void>
    transform?(code: string, id: string, opts?: { ssr?: boolean }): TransformResult | null | Promise<TransformResult | null>
    configureServer?(server: ViteDevServer): void | Promise<void>
    buildStart?(): void | Promise<void>
    buildEnd?(): void | Promise<void>
}
