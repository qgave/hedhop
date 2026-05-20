export interface HedhopPluginOptions {
    /** Custom pages directory for the Server Action reachability manifest only; route loading stays under /src/pages. */
    pagesDir?: string
    debug?: boolean
    validateBoundaries?: boolean
    /** Fail the build on client-boundary Node/server imports instead of warning. */
    boundaryStrict?: boolean
}
