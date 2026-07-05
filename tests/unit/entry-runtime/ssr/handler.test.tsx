import { renderToReadableStream } from 'react-dom/server.edge'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHandleSsr } from '../../../../src/entry-runtime/ssr/handler'
import type {
    CreateFromReadableStream,
    RenderToReadableStream,
    SsrHtmlStream,
} from '../../../../src/entry-runtime/ssr/types'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const htmlStream = (text: string, allReady: Promise<void> = Promise.resolve()): SsrHtmlStream => {
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(encoder.encode(text))
            controller.close()
        },
    }) as SsrHtmlStream
    stream.allReady = allReady
    return stream
}

const readText = async (stream: ReadableStream): Promise<string> => {
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value as Uint8Array)
    }
    return decoder.decode(Buffer.concat(chunks))
}

const deferred = <T = void>(): { promise: Promise<T>; resolve: (value: T) => void } => {
    let resolve = (_value: T): void => {}
    const promise = new Promise<T>((res) => {
        resolve = res
    })
    return { promise, resolve }
}

const makeBranch = () => {
    const cancel = vi.fn(() => Promise.resolve())
    return {
        stream: { cancel } as unknown as ReadableStream,
        cancel,
    }
}

const makeRsc = () => {
    const primary = makeBranch()
    const backup = makeBranch()
    const tee = vi.fn(() => [primary.stream, backup.stream] as [ReadableStream, ReadableStream])
    return {
        rsc: { tee } as unknown as ReadableStream,
        primary,
        backup,
        tee,
    }
}

const baseDeps = (
    createFromReadableStream: CreateFromReadableStream,
    overrides: Partial<{ dev: boolean; getClientEntryUrl: () => string }> = {}
) => ({
    dev: overrides.dev ?? false,
    getClientEntryUrl: overrides.getClientEntryUrl ?? (() => '/entry.js'),
    createFromReadableStream,
    renderToReadableStream,
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe('createHandleSsr', () => {
    it('renders the primary branch and releases only the backup tee branch', async () => {
        const { rsc, primary, backup } = makeRsc()
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
            expect(stream).toBe(primary.stream)
            return { root: <p>ok</p> }
        })
        const onShellError = vi.fn()
        const handleSsr = createHandleSsr(baseDeps(createFromReadableStream))
        const result = await handleSsr(rsc, { title: 'Home' }, { nonce: 'n1', onShellError })
        const html = await readText(result)

        expect(html).toBe(
            '<!DOCTYPE html><p>ok</p>' +
            '<script type="module" src="/entry.js" nonce="n1"></script>'
        )
        expect(primary.cancel).not.toHaveBeenCalled()
        expect(backup.cancel).toHaveBeenCalledTimes(1)
        expect(onShellError).not.toHaveBeenCalled()
    })

    it('retries a retryable primary failure on a fresh backup branch', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { rsc, primary, backup } = makeRsc()
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
            if (stream === primary.stream) throw new Error('Failed to load module script')
            expect(stream).toBe(backup.stream)
            return { root: <p>retried</p> }
        })
        const onShellError = vi.fn()
        const handleSsr = createHandleSsr(baseDeps(createFromReadableStream, { dev: true }))
        const result = await handleSsr(rsc, undefined, { onShellError })
        const html = await readText(result)

        expect(html).toContain('<p>retried</p>')
        expect(primary.cancel).toHaveBeenCalledTimes(1)
        expect(backup.cancel).not.toHaveBeenCalled()
        expect(createFromReadableStream).toHaveBeenCalledTimes(2)
        expect(warn).toHaveBeenCalledWith(
            '[Hedhop SSR] primary render failed, retrying with a fresh RSC branch:',
            expect.any(Error)
        )
        expect(error).not.toHaveBeenCalled()
        expect(onShellError).not.toHaveBeenCalled()
    })

    it('falls back to the CSR shell on a non-retryable failure and reports it', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { rsc, primary, backup } = makeRsc()
        const failure = new Error('component exploded')
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async () => {
            throw failure
        })
        const onShellError = vi.fn()
        const handleSsr = createHandleSsr(baseDeps(createFromReadableStream, { dev: true }))
        const result = await handleSsr(rsc, { title: 'Fallback' }, { nonce: 'n1', onShellError })
        const html = await readText(result)

        expect(html).toContain('hedhop-ssr-fallback')
        expect(html).toContain('<title>Fallback</title>')
        expect(html).toContain('<script type="module" src="/entry.js" nonce="n1"></script>')
        expect(primary.cancel).toHaveBeenCalledTimes(1)
        expect(backup.cancel).toHaveBeenCalledTimes(1)
        expect(createFromReadableStream).toHaveBeenCalledTimes(1)
        expect(error).toHaveBeenCalledWith('[Hedhop SSR] render failed, using CSR shell:', failure)
        expect(onShellError).toHaveBeenCalledWith(failure)
    })

    it('falls back to the CSR shell when the retry also fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const { rsc, primary, backup } = makeRsc()
        const retryFailure = new Error('retry exploded')
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
            if (stream === primary.stream) throw new Error('cold client reference')
            throw retryFailure
        })
        const onShellError = vi.fn()
        const handleSsr = createHandleSsr(baseDeps(createFromReadableStream, { dev: true }))
        const result = await handleSsr(rsc, undefined, { onShellError })
        const html = await readText(result)

        expect(html).toContain('hedhop-ssr-fallback')
        expect(primary.cancel).toHaveBeenCalledTimes(1)
        expect(backup.cancel).toHaveBeenCalledTimes(1)
        expect(createFromReadableStream).toHaveBeenCalledTimes(2)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(error).toHaveBeenCalledWith('[Hedhop SSR] render failed, using CSR shell:', retryFailure)
        expect(onShellError).toHaveBeenCalledWith(retryFailure)
    })

    it('does not retry module-like errors in production', async () => {
        const { rsc, primary, backup } = makeRsc()
        const failure = new Error('cold client reference')
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async () => {
            throw failure
        })
        const onShellError = vi.fn()
        const handleSsr = createHandleSsr(baseDeps(createFromReadableStream, { dev: false }))
        const html = await readText(await handleSsr(rsc, undefined, { onShellError }))

        expect(html).toContain('hedhop-ssr-fallback')
        expect(createFromReadableStream).toHaveBeenCalledTimes(1)
        expect(primary.cancel).toHaveBeenCalledTimes(1)
        expect(backup.cancel).toHaveBeenCalledTimes(1)
        expect(onShellError).toHaveBeenCalledWith(failure)
    })

    it('falls back outside dev and still calls onShellError', async () => {
        const { rsc, primary, backup } = makeRsc()
        const failure = new Error('component exploded')
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async () => {
            throw failure
        })
        const onShellError = vi.fn()
        const handleSsr = createHandleSsr(baseDeps(createFromReadableStream, { dev: false }))
        const result = await handleSsr(rsc, undefined, { onShellError })
        const html = await readText(result)

        expect(html).toContain('hedhop-ssr-fallback')
        expect(primary.cancel).toHaveBeenCalledTimes(1)
        expect(backup.cancel).toHaveBeenCalledTimes(1)
        expect(onShellError).toHaveBeenCalledWith(failure)
    })

    it('waits for allReady when streaming is disabled and returns immediately when enabled', async () => {
        vi.useFakeTimers()
        try {
            const makeStubs = () => {
                const allReady = deferred()
                const renderCalled = deferred()
                const renderStream: RenderToReadableStream = vi.fn(async () => {
                    renderCalled.resolve()
                    return htmlStream('<html><head></head><body>ok</body></html>', allReady.promise)
                })
                const createFromReadableStream: CreateFromReadableStream = vi.fn(async () => ({ root: <p>ok</p> }))
                return { renderStream, createFromReadableStream, allReady, renderCalled }
            }

            const streamingOff = makeStubs()
            const { rsc: rscOff } = makeRsc()
            let offSettled = false
            const offPromise = createHandleSsr({
                dev: false,
                getClientEntryUrl: () => '/entry.js',
                createFromReadableStream: streamingOff.createFromReadableStream,
                renderToReadableStream: streamingOff.renderStream,
            })(rscOff, undefined, { enableStreaming: false }).then((stream) => {
                offSettled = true
                return stream
            })
            await streamingOff.renderCalled.promise
            await vi.advanceTimersByTimeAsync(0)
            expect(offSettled).toBe(false)
            streamingOff.allReady.resolve()
            await readText(await offPromise)
            expect(offSettled).toBe(true)

            const streamingOn = makeStubs()
            const { rsc: rscOn } = makeRsc()
            const onResult = await createHandleSsr({
                dev: false,
                getClientEntryUrl: () => '/entry.js',
                createFromReadableStream: streamingOn.createFromReadableStream,
                renderToReadableStream: streamingOn.renderStream,
            })(rscOn)
            expect(await readText(onResult)).toContain('<body>ok</body>')
        } finally {
            vi.useRealTimers()
        }
    })

    it('waits for the module turn macrotask before retrying a retryable failure', async () => {
        vi.useFakeTimers()
        try {
            const { rsc, primary } = makeRsc()
            const primaryCancelled = deferred()
            primary.cancel.mockImplementationOnce(() => {
                primaryCancelled.resolve()
                return Promise.resolve()
            })
            const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
                if (stream === primary.stream) throw new Error('cold client reference')
                return { root: <p>retried</p> }
            })
            const renderToReadableStream: RenderToReadableStream = vi.fn(async () =>
                htmlStream('<html><head></head><body>ok</body></html>'))
            const promise = createHandleSsr({
                dev: true,
                getClientEntryUrl: () => '/entry.js',
                createFromReadableStream,
                renderToReadableStream,
            })(rsc)

            await primaryCancelled.promise
            expect(createFromReadableStream).toHaveBeenCalledTimes(1)
            expect(renderToReadableStream).not.toHaveBeenCalled()

            await vi.advanceTimersByTimeAsync(0)
            const result = await promise
            expect(createFromReadableStream).toHaveBeenCalledTimes(2)
            expect(renderToReadableStream).toHaveBeenCalledTimes(1)
            expect(await readText(result)).toContain('<body>ok</body>')
        } finally {
            vi.useRealTimers()
        }
    })

    it('aborts during waitForModuleTurn after a retryable failure without starting backup or CSR fallback', async () => {
        vi.useFakeTimers()
        try {
            const { rsc, primary, backup } = makeRsc()
            const primaryCancelled = deferred()
            primary.cancel.mockImplementationOnce(() => {
                primaryCancelled.resolve()
                return Promise.resolve()
            })
            const controller = new AbortController()
            const createFromReadableStream: CreateFromReadableStream = vi.fn(async () => {
                throw new Error('cold client reference')
            })
            const renderToReadableStream: RenderToReadableStream = vi.fn(async () =>
                htmlStream('<html><head></head><body>never</body></html>'))
            const onShellError = vi.fn()
            const promise = createHandleSsr({
                dev: true,
                getClientEntryUrl: () => '/entry.js',
                createFromReadableStream,
                renderToReadableStream,
            })(rsc, undefined, { signal: controller.signal, onShellError })

            await primaryCancelled.promise
            const reason = new Error('aborted during retry turn')
            controller.abort(reason)

            await expect(promise).rejects.toBe(reason)
            expect(primary.cancel).toHaveBeenCalledTimes(1)
            expect(backup.cancel).toHaveBeenCalledTimes(1)
            expect(createFromReadableStream).toHaveBeenCalledTimes(1)
            expect(renderToReadableStream).not.toHaveBeenCalled()
            expect(onShellError).not.toHaveBeenCalled()
        } finally {
            vi.useRealTimers()
        }
    })

    it('aborts while the backup retry render is pending without calling onShellError or CSR fallback', async () => {
        const { rsc, primary, backup } = makeRsc()
        const controller = new AbortController()
        const backupRenderStarted = deferred()
        let resolveRender = (_stream: SsrHtmlStream): void => {}
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
            if (stream === primary.stream) throw new Error('cold client reference')
            expect(stream).toBe(backup.stream)
            return { root: <p>backup</p> }
        })
        const renderToReadableStream: RenderToReadableStream = vi.fn(() => {
            backupRenderStarted.resolve()
            return new Promise<SsrHtmlStream>((resolve) => {
                resolveRender = resolve
            })
        })
        const onShellError = vi.fn()
        const promise = createHandleSsr({
            dev: true,
            getClientEntryUrl: () => '/entry.js',
            createFromReadableStream,
            renderToReadableStream,
        })(rsc, undefined, { signal: controller.signal, onShellError })

        await backupRenderStarted.promise
        const reason = new Error('aborted during backup render')
        controller.abort(reason)

        await expect(promise).rejects.toBe(reason)
        expect(primary.cancel).toHaveBeenCalledTimes(1)
        expect(backup.cancel).toHaveBeenCalledTimes(1)
        expect(createFromReadableStream).toHaveBeenCalledTimes(2)
        expect(renderToReadableStream).toHaveBeenCalledTimes(1)
        expect(onShellError).not.toHaveBeenCalled()

        const lateCancelled = deferred()
        let cancelCount = 0
        const late = new ReadableStream<Uint8Array>({
            cancel() {
                cancelCount++
                lateCancelled.resolve()
            },
        }) as SsrHtmlStream
        late.allReady = Promise.resolve()
        resolveRender(late)
        await lateCancelled.promise
        expect(cancelCount).toBe(1)
    })

    it('forwards formState to both the primary and retry render attempts', async () => {
        const { rsc, primary, backup } = makeRsc()
        const formState = { field: 'value' } as never
        const seen: unknown[] = []
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
            expect(stream === primary.stream || stream === backup.stream).toBe(true)
            return { root: stream === primary.stream ? <p>primary</p> : <p>backup</p> }
        })
        const renderToReadableStream: RenderToReadableStream = vi.fn(async (_node, options) => {
            seen.push(options.formState)
            if (seen.length === 1) throw new Error('cold client reference')
            return htmlStream('<html><head></head><body>backup</body></html>')
        })
        const handleSsr = createHandleSsr({
            dev: true,
            getClientEntryUrl: () => '/entry.js',
            createFromReadableStream,
            renderToReadableStream,
        })
        const result = await handleSsr(rsc, undefined, { formState })

        expect(seen).toEqual([formState, formState])
        expect(createFromReadableStream).toHaveBeenCalledTimes(2)
        expect(await readText(result)).toContain('<body>backup</body>')
    })

    it('rejects with the caller signal reason when aborted in flight and releases streams', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { rsc, primary, backup } = makeRsc()
        const controller = new AbortController()
        let resolveRender = (_stream: SsrHtmlStream): void => {}
        const renderToReadableStream: RenderToReadableStream = vi.fn(() =>
            new Promise<SsrHtmlStream>((resolve) => {
                resolveRender = resolve
            }))
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async () => ({
            root: <p>pending</p>,
        }))
        const onShellError = vi.fn()
        const promise = createHandleSsr({
            dev: true,
            getClientEntryUrl: () => '/entry.js',
            createFromReadableStream,
            renderToReadableStream,
        })(rsc, undefined, { signal: controller.signal, onShellError })

        await vi.waitFor(() => expect(renderToReadableStream).toHaveBeenCalledTimes(1))
        const reason = new Error('client aborted')
        controller.abort(reason)
        await expect(promise).rejects.toBe(reason)
        expect(primary.cancel).toHaveBeenCalledTimes(1)
        expect(backup.cancel).toHaveBeenCalledTimes(1)
        expect(onShellError).not.toHaveBeenCalled()
        expect(error).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()

        const lateCancelCalled = deferred()
        let lateCancelled = 0
        const late = new ReadableStream<Uint8Array>({
            cancel() {
                lateCancelled++
                lateCancelCalled.resolve()
            },
        }) as SsrHtmlStream
        late.allReady = Promise.resolve()
        resolveRender(late)
        await lateCancelCalled.promise
        expect(lateCancelled).toBe(1)
    })

    it('renders with a real tee source and keeps the source intact after releasing backup', async () => {
        let sourceCancelled = 0
        let sourceController: ReadableStreamDefaultController<Uint8Array> | null = null
        const source = new ReadableStream<Uint8Array>({
            start(controller) {
                sourceController = controller
                controller.enqueue(encoder.encode('chunk-1:'))
            },
            cancel() {
                sourceCancelled++
            },
        })
        let primaryReader: ReadableStreamDefaultReader<Uint8Array> | null = null
        const chunks: Uint8Array[] = []
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
            primaryReader = stream.getReader()
            const first = await primaryReader.read()
            if (first.value) chunks.push(first.value)
            return { root: <p>ok</p> }
        })
        const renderToReadableStream: RenderToReadableStream = vi.fn(async () =>
            htmlStream('<html><head></head><body>ok</body></html>'))

        const result = await createHandleSsr({
            dev: false,
            getClientEntryUrl: () => '/entry.js',
            createFromReadableStream,
            renderToReadableStream,
        })(source)

        expect(sourceCancelled).toBe(0)
        sourceController!.enqueue(encoder.encode('chunk-2:'))
        sourceController!.enqueue(encoder.encode('chunk-3'))
        sourceController!.close()

        while (true) {
            const { done, value } = await primaryReader!.read()
            if (done) break
            chunks.push(value)
        }
        expect(decoder.decode(Buffer.concat(chunks))).toBe('chunk-1:chunk-2:chunk-3')
        expect(sourceCancelled).toBe(0)
        expect(await readText(result)).toContain('<body>ok</body>')
    })

    it('renders with a real tee source and cancels both branches when the decoder cancels mid-stream', async () => {
        const sourceCancelCalled = deferred()
        let sourceCancelled = 0
        const source = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(encoder.encode('partial'))
            },
            cancel() {
                sourceCancelled++
                sourceCancelCalled.resolve()
            },
        })
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
            const reader = stream.getReader()
            const { value } = await reader.read()
            expect(decoder.decode(value)).toBe('partial')
            void reader.cancel().catch(() => {})
            return { root: <p>ok</p> }
        })
        const renderToReadableStream: RenderToReadableStream = vi.fn(async () =>
            htmlStream('<html><head></head><body>ok</body></html>'))
        const result = await createHandleSsr({
            dev: false,
            getClientEntryUrl: () => '/entry.js',
            createFromReadableStream,
            renderToReadableStream,
        })(source)

        expect(await readText(result)).toContain('<body>ok</body>')
        await sourceCancelCalled.promise
        expect(sourceCancelled).toBe(1)
    })

    it('falls back on a real tee source error mid-stream without hanging', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const source = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(encoder.encode('partial'))
                controller.error(new Error('stream exploded'))
            },
        })
        const createFromReadableStream: CreateFromReadableStream = vi.fn(async (stream) => {
            const reader = stream.getReader()
            while (true) {
                const { done } = await reader.read()
                if (done) break
            }
            return { root: <p>never</p> }
        })
        const renderToReadableStream: RenderToReadableStream = vi.fn(async () =>
            htmlStream('<html><head></head><body><div class="hedhop-ssr-fallback"></div></body></html>'))
        const onShellError = vi.fn()
        const result = await createHandleSsr({
            dev: true,
            getClientEntryUrl: () => '/entry.js',
            createFromReadableStream,
            renderToReadableStream,
        })(source, undefined, { onShellError })

        expect(await readText(result)).toContain('hedhop-ssr-fallback')
        expect(renderToReadableStream).toHaveBeenCalledTimes(1)
        expect(onShellError).toHaveBeenCalledWith(expect.objectContaining({ message: 'stream exploded' }))
        expect(error).toHaveBeenCalledWith(
            '[Hedhop SSR] render failed, using CSR shell:',
            expect.objectContaining({ message: 'stream exploded' })
        )
        expect(warn).not.toHaveBeenCalled()
    })
})
