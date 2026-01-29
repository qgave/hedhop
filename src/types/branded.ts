declare const __brand: unique symbol

export type Brand<T, B extends string> = T & { readonly [__brand]: B }
export type Unbrand<T> = T extends Brand<infer U, string> ? U : T
export type BrandOf<T> = T extends Brand<unknown, infer B> ? B : never

/** Escape hatch for values already validated at a boundary; prefer the validate* helpers when validation is required. */
export const brand = <T extends Brand<unknown, string>>(v: Unbrand<T>): T => v as T
export const unbrand = <T extends Brand<unknown, string>>(v: T): Unbrand<T> => v as Unbrand<T>

export type RouteParam<N extends string = string> = Brand<string, `route:${N}`>
export const routeParam = <N extends string>(v: string): RouteParam<N> => v as RouteParam<N>

export type ModuleRef = Brand<string, 'module'>
export const moduleRef = (value: string): ModuleRef =>
    value.replace(/^@\//, '').replace(/^\/+/, '') as ModuleRef

export type UUID = Brand<string, 'uuid'>
export type Email = Brand<string, 'email'>
export type Slug = Brand<string, 'slug'>

type BrandedValidationResult<T> = { success: true; value: T } | { success: false; error: string }

const PATTERNS = {
    uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    slug: /^[a-z0-9]+(?:-[a-z0-9]+)*$/
} as const

const createValidator = <T extends Brand<string, string>>(
    pattern: RegExp,
    label: string
) => (v: string): BrandedValidationResult<T> =>
        pattern.test(v)
            ? { success: true, value: v as T }
            : { success: false, error: `invalid ${label}: ${v}` }

export const validateUUID = createValidator<UUID>(PATTERNS.uuid, 'uuid')
export const validateEmail = createValidator<Email>(PATTERNS.email, 'email')
export const validateSlug = createValidator<Slug>(PATTERNS.slug, 'slug')

export const createTypeGuard = <T extends Brand<string, string>>(
    check: (v: string) => boolean
): (v: unknown) => v is T => {
    return (v): v is T => typeof v === 'string' && check(v)
}

