import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToReadableStream } from 'react-dom/server.edge'
import { getNonce } from '../../../../src/security/nonce'
import { render, renderRoot } from '../../../../src/entry-runtime/ssr/render'
import type {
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

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
    let resolve = (): void => {}
    const promise = new Promise<void>((res) => {
        resolve = res
    })
    return { promise, resolve }
}

afterEach(() => {
    vi.restoreAllMocks()
})

describe('renderRoot', () => {
    it('runs rendering inside the nonce context and forwards render options', async () => {
        const nonceSeen: Array<string | undefined> = []
        const received: Array<{ nonce?: string; formState?: unknown; signal?: AbortSignal }> = []
        const renderStream: RenderToReadableStream = async (_node, options) => {
            nonceSeen.push(getNonce())
            received.push(options)
            return htmlStream('<p>ok</p>')
        }
        const controller = new AbortController()
        const formState = { id: '1' } as never
        const result = await renderRoot(
            <p>ok</p>,
            'nonce-1',
            true,
            controller.signal,
            formState,
            { dev: false, renderToReadableStream: renderStream }
        )
        expect(nonceSeen).toEqual(['nonce-1'])
        expect(received[0].nonce).toBe('nonce-1')
        expect(received[0].formState).toBe(formState)
        expect(received[0].signal).toBe(controller.signal)
        expect(await readText(result)).toBe('<p>ok</p>')
    })

    it('does not wait for allReady when streaming is enabled', async () => {
        const pending = deferred()
        const renderStream: RenderToReadableStream = async () => htmlStream('<p>ok</p>', pending.promise)
        const result = await renderRoot(<p>ok</p>, undefined, true, undefined, undefined, {
            dev: false,
            renderToReadableStream: renderStream,
        })
        expect(result).toBeInstanceOf(ReadableStream)
    })

    it('waits for allReady when streaming is disabled', async () => {
        vi.useFakeTimers()
        try {
            const pending = deferred()
            const renderCalled = deferred()
            const renderStream: RenderToReadableStream = async () => {
                renderCalled.resolve()
                return htmlStream('<p>ok</p>', pending.promise)
            }
            let settled = false
            const resultPromise = renderRoot(<p>ok</p>, undefined, false, undefined, undefined, {
                dev: false,
                renderToReadableStream: renderStream,
            }).then((value) => {
                settled = true
                return value
            })
            await renderCalled.promise
            await vi.advanceTimersByTimeAsync(0)
            expect(settled).toBe(false)
            pending.resolve()
            const result = await resultPromise
            expect(settled).toBe(true)
            expect(await readText(result)).toBe('<p>ok</p>')
        } finally {
            vi.useRealTimers()
        }
    })

    it('logs render errors in dev mode and ignores undefined errors', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        let onError: ((error: unknown) => void) | undefined
        const capture: RenderToReadableStream = async (_node, options) => {
            onError = options.onError
            return htmlStream('<p>ok</p>')
        }
        await renderRoot(<p>ok</p>, undefined, true, undefined, undefined, {
            dev: true,
            renderToReadableStream: capture,
        })
        onError?.(undefined)
        expect(errorSpy).not.toHaveBeenCalled()
        const error = new Error('render error')
        onError?.(error)
        expect(errorSpy).toHaveBeenCalledWith('[Hedhop SSR]', error)
    })

    it('rejects with the signal reason when aborted', async () => {
        const reason = new Error('aborted render')
        const controller = new AbortController()
        controller.abort(reason)
        const renderStream: RenderToReadableStream = async () => htmlStream('<p>ok</p>')
        await expect(renderRoot(
            <p>ok</p>,
            undefined,
            true,
            controller.signal,
            undefined,
            { dev: false, renderToReadableStream: renderStream }
        )).rejects.toBe(reason)
    })

    it('rejects with the signal reason when aborted while renderToReadableStream is pending and cancels the late stream', async () => {
        const controller = new AbortController()
        let resolveStream = (_stream: SsrHtmlStream): void => {}
        const renderStream: RenderToReadableStream = vi.fn(() =>
            new Promise<SsrHtmlStream>((resolve) => {
                resolveStream = resolve
            }))
        const pending = renderRoot(
            <p>pending</p>,
            undefined,
            true,
            controller.signal,
            undefined,
            { dev: false, renderToReadableStream: renderStream }
        )
        await vi.waitFor(() => expect(renderStream).toHaveBeenCalledTimes(1))
        const reason = new Error('render aborted')
        controller.abort(reason)
        await expect(pending).rejects.toBe(reason)

        const lateCancelCalled = deferred()
        let cancelled = 0
        const late = new ReadableStream<Uint8Array>({
            cancel() {
                cancelled++
                lateCancelCalled.resolve()
            },
        }) as SsrHtmlStream
        late.allReady = Promise.resolve()
        resolveStream(late)
        await lateCancelCalled.promise
        expect(cancelled).toBe(1)
    })

    it('rejects with the signal reason and cancels the html stream when aborted while allReady is pending', async () => {
        const controller = new AbortController()
        const pendingReady = deferred()
        const readyAccessed = deferred()
        const streamCancelCalled = deferred()
        let cancelled = 0
        const stream = new ReadableStream<Uint8Array>({
            start(streamController) {
                streamController.enqueue(encoder.encode('<p>pending</p>'))
            },
            cancel() {
                cancelled++
                streamCancelCalled.resolve()
            },
        }) as SsrHtmlStream
        Object.defineProperty(stream, 'allReady', {
            get() {
                readyAccessed.resolve()
                return pendingReady.promise
            },
        })
        const renderStream: RenderToReadableStream = vi.fn(async () => stream)
        const pending = renderRoot(
            <p>pending</p>,
            undefined,
            false,
            controller.signal,
            undefined,
            { dev: false, renderToReadableStream: renderStream }
        )
        await readyAccessed.promise

        const reason = new Error('allReady aborted')
        controller.abort(reason)
        await expect(pending).rejects.toBe(reason)
        await streamCancelCalled.promise
        expect(cancelled).toBe(1)

        pendingReady.resolve()
    })
})

describe('render', () => {
    it('decodes the RSC payload, renders HTML and injects the client entry', async () => {
        const createFromReadableStream = vi.fn(async () => ({ root: <p>hello</p> }))
        const rsc = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(encoder.encode('payload'))
                controller.close()
            },
        })
        const result = await render(rsc, '/entry.js', 'n1', true, undefined, undefined, {
            dev: false,
            renderToReadableStream,
            createFromReadableStream,
        })
        const html = await readText(result)
        expect(createFromReadableStream).toHaveBeenCalledWith(rsc)
        expect(html).toBe(
            '<!DOCTYPE html><p>hello</p>' +
            '<script type="module" src="/entry.js" nonce="n1"></script>'
        )
    })

    it('rejects when the RSC decode is aborted', async () => {
        const reason = new Error('decode aborted')
        const controller = new AbortController()
        controller.abort(reason)
        const createFromReadableStream = () => new Promise<never>(() => {})
        const rsc = new ReadableStream()
        await expect(render(rsc, '/entry.js', undefined, true, controller.signal, undefined, {
            dev: false,
            renderToReadableStream,
            createFromReadableStream,
        })).rejects.toBe(reason)
    })
})
