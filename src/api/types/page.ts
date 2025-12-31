export type Params = Record<string, string | undefined>
export type PageParams = Params

export type PageProps = { params: Params }
export type LayoutProps = { children: React.ReactNode }

export type Meta = {
    title?: string
    description?: string
    ogImage?: string
    canonical?: string
    robots?: string
    lang?: string
    [k: string]: string | undefined
}
export type PageMetadata = Meta

export type SSRStrategy = 'full' | 'meta-only'

export type PageConfig = {
    meta?: PageMetadata
    metadata?: PageMetadata
    ssr?: SSRStrategy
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
