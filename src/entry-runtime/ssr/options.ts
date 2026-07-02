import type { ReactFormState } from 'react-dom/client'
import { DEFAULT_SSR_TIMEOUT_MS } from '../../shared/constants'

/** @internal */
export { DEFAULT_SSR_TIMEOUT_MS }

export interface ServerRenderOptions {
    enableStreaming?: boolean
    nonce?: string
    timeoutMs?: number
    formState?: ReactFormState
    signal?: AbortSignal
    onShellError?: (error: unknown) => void
}

export const createRenderSignal = (opts: ServerRenderOptions): AbortSignal => {
    const timeoutSignal = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_SSR_TIMEOUT_MS)
    return opts.signal
        ? AbortSignal.any([opts.signal, timeoutSignal])
        : timeoutSignal
}
