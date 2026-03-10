export { }

declare global {
    const __HEDHOP_DEBUG__: boolean
    const __HEDHOP_TRAILING_SLASH__: boolean | 'remove' | 'add' | 'preserve'
    const __HEDHOP_BASE__: string
    const __HEDHOP_STREAMING__: boolean
    const __HEDHOP_SSR_TIMEOUT__: number
    const __HEDHOP_SSR_TIMEOUT_DEFAULT__: number
    const __HEDHOP_CSP_MODE__: 'report-only' | 'enforce' | 'off'
    const __HEDHOP_ALLOWED_ORIGINS__: string[]
    const __HEDHOP_TRUST_SAME_SITE__: boolean
    const __HEDHOP_EXEMPT_PATHS__: string[]
    const __HEDHOP_DEV_CLIENT_ENTRY_SHORT_PATH__: string
    const __HEDHOP_DEV_CLIENT_ENTRY_VIRTUAL_PATH__: string
}
