export type Params = Record<string, string | undefined>
export type PageParams = Params

export type PageProps = { params: Params }
export type LayoutProps = { children: React.ReactNode }

type Meta = {
    title?: string
    description?: string
    ogTitle?: string
    ogDescription?: string
    ogImage?: string
    ogImageAlt?: string
    ogUrl?: string
    /** Open Graph object type. Alias: `type`. Defaults to `website`. */
    ogType?: string
    type?: string
    twitterCard?: string
    twitterSite?: string
    twitterCreator?: string
    twitterTitle?: string
    twitterDescription?: string
    twitterImage?: string
    themeColor?: string
    keywords?: string
    canonical?: string
    robots?: string
    [k: string]: string | undefined
}
export type PageMetadata = Meta

export type PageConfig = {
    meta?: PageMetadata
    metadata?: PageMetadata
    /** Set true to opt into the router's Suspense boundary (default false). */
    suspense?: boolean
    redirect?: string
    redirectStatus?: number
}

export type ConfigContext = {
    params: Params
    url?: string
    request?: Request
}

export type ConfigExport = PageConfig | ((ctx: ConfigContext) => PageConfig) | ((ctx: ConfigContext) => Promise<PageConfig>)

export type PageModule = {
    default: React.ComponentType<PageProps>
    config?: ConfigExport
}
