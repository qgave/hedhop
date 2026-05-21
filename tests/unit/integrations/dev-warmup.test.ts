import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import glob from 'fast-glob'
import type { Plugin } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { devWarmupPlugin } from '../../../src/integrations/vite/dev-warmup'

vi.mock('fast-glob', async (importOriginal) => {
    const actual = await importOriginal<typeof import('fast-glob')>()
    return {
        ...actual,
        default: vi.fn(actual.default),
    }
})

const dirs: string[] = []

afterEach(async () => {
    vi.mocked(glob).mockClear()
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const writeProjectFile = async (root: string, relative: string, content: string): Promise<void> => {
    const target = join(root, relative)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
}

const createProject = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'hedhop-warmup-'))
    dirs.push(dir)
    await writeProjectFile(dir, 'src/client-a.tsx', "'use client'\nexport const A = 1\n")
    await writeProjectFile(dir, 'src/components/client-b.tsx', "'use client'\nexport const B = 1\n")
    await writeProjectFile(dir, 'src/server-only.tsx', 'export const C = 1\n')
    return dir
}

type Middleware = (req: unknown, res: unknown, next: () => void) => void

interface Harness {
    middleware: Middleware | undefined
    imported: string[]
    warn: ReturnType<typeof vi.fn>
    runnerImport: ReturnType<typeof vi.fn>
    server: {
        config: {
            root: string
            logger: { warn: ReturnType<typeof vi.fn> }
        }
        environments: {
            ssr: {
                runner: {
                    import: ReturnType<typeof vi.fn>
                }
            }
        }
        middlewares: {
            use: ReturnType<typeof vi.fn>
        }
    }
    runRequest: () => Promise<void>
}

const createHarness = (
    root: string,
    importImpl: (id: string) => Promise<void> = async () => {}
): Harness => {
    const imported: string[] = []
    const warn = vi.fn()
    const runnerImport = vi.fn(async (id: string) => {
        await importImpl(id)
        imported.push(id)
    })
    const harness: Harness = {
        middleware: undefined,
        imported,
        warn,
        runnerImport,
        server: {
            config: {
                root,
                logger: { warn },
            },
            environments: {
                ssr: {
                    runner: {
                        import: runnerImport,
                    },
                },
            },
            middlewares: {
                use: vi.fn((handler: Middleware) => {
                    harness.middleware = handler
                }),
            },
        },
        async runRequest() {
            if (!harness.middleware) return
            await new Promise<void>((resolve) => {
                harness.middleware?.({}, {}, resolve)
            })
        },
    }
    return harness
}

const configureWarmup = (plugin: Plugin, harness: Harness): void => {
    const handler = plugin.configureServer
    ;(handler as (server: Harness['server']) => void)(harness.server)
}

const runWarmup = async (
    plugin: Plugin,
    root: string
): Promise<{ imported: string[]; middlewareUsed: boolean; warn: ReturnType<typeof vi.fn> }> => {
    const harness = createHarness(root)
    configureWarmup(plugin, harness)
    if (!harness.middleware) {
        return { imported: harness.imported, middlewareUsed: false, warn: harness.warn }
    }
    await harness.runRequest()
    return { imported: harness.imported, middlewareUsed: true, warn: harness.warn }
}

describe('devWarmupPlugin', () => {
    it('warms all client modules when enabled with true', async () => {
        const root = await createProject()
        const result = await runWarmup(devWarmupPlugin(() => true), root)
        expect(result.middlewareUsed).toBe(true)
        expect(result.imported.sort()).toEqual(['/src/client-a.tsx', '/src/components/client-b.tsx'])
    })

    it('filters client modules by path or directory prefix', async () => {
        const root = await createProject()
        await writeProjectFile(root, 'src/components-extra/client-c.tsx', "'use client'\nexport const C = 1\n")
        const result = await runWarmup(devWarmupPlugin(() => ['/src/components']), root)
        expect(result.imported).toEqual(['/src/components/client-b.tsx'])
    })

    it('matches exact file filters and trailing slash directory filters', async () => {
        const root = await createProject()
        await writeProjectFile(root, 'src/client-ab.tsx', "'use client'\nexport const AB = 1\n")
        await writeProjectFile(root, 'src/components-extra/client-c.tsx', "'use client'\nexport const C = 1\n")

        const exact = await runWarmup(devWarmupPlugin(() => ['/src/client-a.tsx']), root)
        expect(exact.imported).toEqual(['/src/client-a.tsx'])

        const trailingSlash = await runWarmup(devWarmupPlugin(() => ['/src/components/']), root)
        expect(trailingSlash.imported).toEqual(['/src/components/client-b.tsx'])
    })

    it('warms all client modules when warmup is undefined', async () => {
        const root = await createProject()
        const result = await runWarmup(devWarmupPlugin(() => undefined), root)
        expect(result.middlewareUsed).toBe(true)
        expect(result.imported.sort()).toEqual(['/src/client-a.tsx', '/src/components/client-b.tsx'])
    })

    it('does not register warmup middleware when disabled', async () => {
        const root = await createProject()
        const result = await runWarmup(devWarmupPlugin(() => false), root)
        expect(result.middlewareUsed).toBe(false)
        expect(result.imported).toEqual([])
    })

    it('logs a module import failure and continues warming the remaining modules', async () => {
        const root = await createProject()
        const harness = createHarness(root, async (id) => {
            if (id === '/src/client-a.tsx') throw new Error('import exploded')
        })
        configureWarmup(devWarmupPlugin(() => true), harness)
        await harness.runRequest()

        expect(harness.imported).toEqual(['/src/components/client-b.tsx'])
        expect(harness.warn).toHaveBeenCalledWith(
            '[Hedhop] Failed to warm client module /src/client-a.tsx: import exploded'
        )
    })

    it('formats non-Error import failures', async () => {
        const root = await createProject()
        const harness = createHarness(root, async (id) => {
            if (id === '/src/client-a.tsx') throw 'offline'
        })
        configureWarmup(devWarmupPlugin(() => true), harness)
        await harness.runRequest()

        expect(harness.imported).toEqual(['/src/components/client-b.tsx'])
        expect(harness.warn).toHaveBeenCalledWith(
            '[Hedhop] Failed to warm client module /src/client-a.tsx: offline'
        )
    })

    it('warns and calls next when scanning client modules fails', async () => {
        const root = await createProject()
        vi.mocked(glob).mockRejectedValueOnce(new Error('scan exploded'))
        const harness = createHarness(root)
        configureWarmup(devWarmupPlugin(() => true), harness)

        await harness.runRequest()

        expect(harness.runnerImport).not.toHaveBeenCalled()
        expect(harness.warn).toHaveBeenCalledWith(
            '[Hedhop] Client warm-up failed: scan exploded'
        )
    })

    it('memoizes warmup between requests so each module imports once', async () => {
        const root = await createProject()
        const harness = createHarness(root)
        configureWarmup(devWarmupPlugin(() => true), harness)

        await Promise.all([harness.runRequest(), harness.runRequest(), harness.runRequest()])
        await harness.runRequest()

        expect(harness.imported.sort()).toEqual(['/src/client-a.tsx', '/src/components/client-b.tsx'])
        expect(harness.runnerImport).toHaveBeenCalledTimes(2)
        expect(harness.runnerImport).toHaveBeenCalledWith('/src/client-a.tsx')
        expect(harness.runnerImport).toHaveBeenCalledWith('/src/components/client-b.tsx')
    })
})
