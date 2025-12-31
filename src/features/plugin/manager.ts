import type { HedhopPlugin } from './types'

type PluginHookName = keyof HedhopPlugin

interface HookContext {
    plugin: HedhopPlugin
    hook: string
    args: unknown[]
}

export class PluginManager {
    private plugins: HedhopPlugin[] = []
    private dirty = false

    register(plugin: HedhopPlugin): void {
        this.plugins.push(plugin)
        this.dirty = true
    }

    getPlugins(): HedhopPlugin[] {
        if (this.dirty) this.sortPlugins()
        return [...this.plugins]
    }

    async hookParallel<K extends PluginHookName>(name: K, ...args: unknown[]): Promise<void> {
        if (this.dirty) this.sortPlugins()

        await Promise.all(this.plugins.map(async p => {
            const hook = p[name]
            if (typeof hook !== 'function') return
            try {
                await (hook as Function).apply(p, args)
            } catch (e) {
                this.handleError({ plugin: p, hook: name as string, args }, e)
            }
        }))
    }

    async hookSerial<K extends PluginHookName>(name: K, ...args: unknown[]): Promise<void> {
        if (this.dirty) this.sortPlugins()

        for (const p of this.plugins) {
            const hook = p[name]
            if (typeof hook !== 'function') continue
            try {
                await (hook as Function).apply(p, args)
            } catch (e) {
                this.handleError({ plugin: p, hook: name as string, args }, e)
            }
        }
    }

    async transform(code: string, id: string, opts?: { ssr?: boolean }): Promise<string> {
        if (this.dirty) this.sortPlugins()
        let result = code

        for (const p of this.plugins) {
            if (!p.transform) continue
            try {
                const out = await p.transform.call(p, result, id, opts)
                if (out && typeof out === 'object' && 'code' in out) result = out.code
                else if (typeof out === 'string') result = out
            } catch (e) {
                this.handleError({ plugin: p, hook: 'transform', args: [code, id] }, e)
            }
        }
        return result
    }

    private sortPlugins(): void {
        const pre: HedhopPlugin[] = []
        const normal: HedhopPlugin[] = []
        const post: HedhopPlugin[] = []

        for (const p of this.plugins) {
            if (p.enforce === 'pre') pre.push(p)
            else if (p.enforce === 'post') post.push(p)
            else normal.push(p)
        }

        this.plugins = [...pre, ...normal, ...post]
        this.dirty = false
    }

    private handleError(ctx: HookContext, error: unknown): never {
        const msg = error instanceof Error ? error.message : String(error)
        throw new Error(`[HedhopPlugin] ${ctx.plugin.name} failed hook "${ctx.hook}": ${msg}`)
    }
}

export function createPluginManager(): PluginManager {
    return new PluginManager()
}
