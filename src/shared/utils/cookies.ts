const decodeCookieValue = (value: string): string => {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

export const parseCookies = (header: string | null): Record<string, string> => {
    if (!header) return {}
    const cookies: Record<string, string> = {}
    for (const chunk of header.split(';')) {
        const [key, ...val] = chunk.trim().split('=')
        const name = key.trim()
        if (!name) continue
        Object.defineProperty(cookies, name, {
            value: decodeCookieValue(val.join('=').trim()),
            enumerable: true,
            configurable: true,
            writable: true,
        })
    }
    return cookies
}

export const readCookie = (header: string | null, name: string): string | undefined => {
    if (!header) return undefined
    for (const chunk of header.split(';')) {
        const [key, ...val] = chunk.trim().split('=')
        if (key.trim() !== name) continue
        return decodeCookieValue(val.join('=').trim())
    }
    return undefined
}

export interface CookieOptions {
    maxAge?: number
    expires?: Date
    path?: string
    domain?: string
    secure?: boolean
    httpOnly?: boolean
    sameSite?: 'Strict' | 'Lax' | 'None'
}

// RFC 6265 cookie-name = token (RFC 2616)
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
// printable ASCII path: no spaces, quotes, commas, semicolons, or backslashes
const COOKIE_PATH_PATTERN = /^\/[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*$/
const DOMAIN_LABEL_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/
const SAME_SITE_VALUES = new Set(['Strict', 'Lax', 'None'])

const isValidDomain = (domain: string): boolean => {
    if (typeof domain !== 'string' || domain.length === 0 || domain.length > 253) return false
    const value = domain.startsWith('.') ? domain.slice(1) : domain
    if (!value || value.length > 253) return false
    return value.split('.').every((label) => DOMAIN_LABEL_PATTERN.test(label))
}

const assertCookieName = (name: string): void => {
    if (typeof name !== 'string' || !COOKIE_NAME_PATTERN.test(name)) {
        throw new TypeError(`Invalid cookie name: ${String(name)}`)
    }
}

const assertCookiePath = (path: string): void => {
    if (typeof path !== 'string' || !COOKIE_PATH_PATTERN.test(path)) {
        throw new TypeError(`Invalid cookie path: ${String(path)}`)
    }
}

const assertCookieDomain = (domain: string): void => {
    if (!isValidDomain(domain)) {
        throw new TypeError(`Invalid cookie domain: ${String(domain)}`)
    }
}

const assertCookieMaxAge = (maxAge: number): void => {
    if (typeof maxAge !== 'number' || !Number.isSafeInteger(maxAge)) {
        throw new TypeError(`Invalid cookie maxAge: ${String(maxAge)}`)
    }
}

const assertCookieSameSite = (sameSite: CookieOptions['sameSite']): 'Strict' | 'Lax' | 'None' => {
    if (typeof sameSite !== 'string' || !SAME_SITE_VALUES.has(sameSite)) {
        throw new TypeError(`Invalid cookie sameSite: ${String(sameSite)}`)
    }
    return sameSite
}

const assertCookieExpires = (expires: Date): void => {
    if (!(expires instanceof Date) || Number.isNaN(expires.getTime())) {
        throw new TypeError('Invalid cookie expires date')
    }
}

const assertCookieFlags = (options: CookieOptions): void => {
    if (options.secure !== undefined && typeof options.secure !== 'boolean') {
        throw new TypeError('Invalid cookie secure flag')
    }
    if (options.httpOnly !== undefined && typeof options.httpOnly !== 'boolean') {
        throw new TypeError('Invalid cookie httpOnly flag')
    }
}

const assertCookiePrefixRules = (name: string, options: CookieOptions): void => {
    if (name.startsWith('__Host-')) {
        if (options.secure !== true) {
            throw new TypeError('Cookies with the __Host- prefix must set Secure')
        }
        if (options.path !== '/') {
            throw new TypeError('Cookies with the __Host- prefix must use Path=/')
        }
        if (options.domain !== undefined) {
            throw new TypeError('Cookies with the __Host- prefix must not set Domain')
        }
    }
    if (name.startsWith('__Secure-') && options.secure !== true) {
        throw new TypeError('Cookies with the __Secure- prefix must set Secure')
    }
}

export const serializeCookie = (name: string, value: string, options: CookieOptions = {}): string => {
    assertCookieName(name)
    if (typeof value !== 'string') {
        throw new TypeError(`Invalid cookie value for ${name}`)
    }
    if (typeof options !== 'object' || options === null || Array.isArray(options)) {
        throw new TypeError('Invalid cookie options')
    }
    assertCookieFlags(options)
    assertCookiePrefixRules(name, options)
    const encodedValue = encodeURIComponent(value)
    const parts = [`${name}=${encodedValue}`]
    if (options.path) {
        assertCookiePath(options.path)
        parts.push(`Path=${options.path}`)
    }
    if (options.domain) {
        assertCookieDomain(options.domain)
        parts.push(`Domain=${options.domain}`)
    }
    if (options.httpOnly) parts.push('HttpOnly')
    if (options.secure) parts.push('Secure')
    if (options.sameSite !== undefined) {
        parts.push(`SameSite=${assertCookieSameSite(options.sameSite)}`)
    }
    if (options.maxAge !== undefined) {
        assertCookieMaxAge(options.maxAge)
        parts.push(`Max-Age=${options.maxAge}`)
    }
    if (options.expires !== undefined) {
        assertCookieExpires(options.expires)
        parts.push(`Expires=${options.expires.toUTCString()}`)
    }
    return parts.join('; ')
}
