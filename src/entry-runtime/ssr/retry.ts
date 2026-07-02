export const isRetryableRenderError = (error: unknown): boolean => {
    if (!(error instanceof Error)) return false
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return false
    const message = `${error.name}: ${error.message}`
    if (/first render.*cold|cold client|client reference|module turn|module runner|module evaluation|failed to load module|importing a module script failed|dynamically imported module/i.test(message)) {
        return true
    }
    const stack = error.stack ?? ''
    return /client reference|__vite_rsc|vite-rsc|plugin-rsc|module-runner/i.test(stack)
}
