declare module 'virtual:hedhop/action-manifest' {
    const manifest: {
        pages: Record<string, string[]>
        layouts: Record<string, string[]>
    } | null
    export default manifest
}
