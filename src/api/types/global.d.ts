export { }

declare global {
    const __HEDHOP_CONFIG__: import('./config').Config
    const __HEDHOP_DEBUG__: boolean
    const __HEDHOP_PAGES_DIR__: string
}
