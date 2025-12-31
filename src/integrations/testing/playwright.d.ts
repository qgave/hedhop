declare module '@playwright/test' {
    export interface Page {
        goto(url: string): Promise<void>
        waitForLoadState(state: string): Promise<void>
        waitForSelector(selector: string, options?: { timeout?: number }): Promise<unknown>
        screenshot(options?: { path?: string; fullPage?: boolean }): Promise<Buffer>
        setViewportSize(size: { width: number; height: number }): Promise<void>
        evaluate<T>(fn: () => T | Promise<T>): Promise<T>
    }
}
