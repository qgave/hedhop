import type { PageMetadata as PageMeta } from '../../types'
import { createRenderSignal, type ServerRenderOptions } from './options'
import { render } from './render'
import { isRetryableRenderError } from './retry'
import { csrShell } from './shell'
import { abortReason, cancelStream, raceWithSignal, waitForModuleTurn } from './stream'
import type { SsrRuntimeDeps } from './types'

export type HandleSsr = (
    rsc: ReadableStream,
    meta?: PageMeta,
    opts?: ServerRenderOptions
) => Promise<ReadableStream>

const throwIfAborted = (signal: AbortSignal | undefined): void => {
    if (signal?.aborted) throw abortReason(signal)
}

const reportRenderFailure = (
    deps: SsrRuntimeDeps,
    error: unknown,
    opts: ServerRenderOptions
): void => {
    if (deps.dev) console.error('[Hedhop SSR] render failed, using CSR shell:', error)
    opts.onShellError?.(error)
}

export const createHandleSsr = (deps: SsrRuntimeDeps): HandleSsr => {
    const handleSsr: HandleSsr = async (rsc, meta, opts = {}) => {
        const clientEntry = deps.getClientEntryUrl()
        const [primary, backup] = rsc.tee()
        let backupReleased = false
        const releaseBackup = (): void => {
            if (backupReleased) return
            backupReleased = true
            cancelStream(backup)
        }
        const signal = createRenderSignal(opts)
        const renderOptions = [
            clientEntry,
            opts.nonce,
            opts.enableStreaming !== false,
            signal,
            opts.formState,
        ] as const
        const renderDeps = {
            dev: deps.dev,
            renderToReadableStream: deps.renderToReadableStream,
            createFromReadableStream: deps.createFromReadableStream,
        }

        try {
            const result = await render(primary, ...renderOptions, renderDeps)
            // tee'd stream: cancelling this branch doesn't cancel the source while the primary is still open
            releaseBackup()
            return result
        } catch (error) {
            cancelStream(primary)
            if (opts.signal?.aborted) {
                releaseBackup()
                throwIfAborted(opts.signal)
            }
            // dev only: lazy module-runner evaluation can race the first SSR pass; prod errors are real
            if (!deps.dev || !isRetryableRenderError(error)) {
                releaseBackup()
                reportRenderFailure(deps, error, opts)
                return csrShell(meta, clientEntry, opts.nonce, renderDeps)
            }
            if (deps.dev) {
                console.warn('[Hedhop SSR] primary render failed, retrying with a fresh RSC branch:', error)
            }
        }

        // cold client ref may still be evaluating; give the module runner a tick before reading a fresh RSC branch
        try {
            await raceWithSignal(waitForModuleTurn(), opts.signal)
        } catch (error) {
            releaseBackup()
            throw error
        }

        try {
            return await render(backup, ...renderOptions, renderDeps)
        } catch (error) {
            releaseBackup()
            throwIfAborted(opts.signal)
            reportRenderFailure(deps, error, opts)
        }

        return csrShell(meta, clientEntry, opts.nonce, renderDeps)
    }

    return handleSsr
}
