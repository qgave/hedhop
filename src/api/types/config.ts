export type RSC = {
    streaming?: boolean
    partial?: boolean
    actionsPrefix?: string
}

export type Routing = {
    base?: string
    trailingSlash?: boolean | 'remove' | 'add' | 'preserve'
    i18n?: boolean | { locales: string[]; default: string; detect?: boolean }
}

export type Config = {
    compressed?: boolean
    debug?: boolean
    hmr?: boolean

    rsc?: RSC
    routing?: Routing
    env?: {
        development?: Partial<Omit<Config, 'env'>>
        production?: Partial<Omit<Config, 'env'>>
        test?: Partial<Omit<Config, 'env'>>
    }
}

export function defineConfig(c: Config): Config {
    if (c.routing?.base && !c.routing.base.startsWith('/')) {
        throw new Error('Routing base must start with /')
    }
    return c
}

export const defaults: Config = {
    compressed: true,

    rsc: { streaming: true, partial: true, actionsPrefix: '/_actions' },
    routing: { base: '/', trailingSlash: 'remove' }
}
