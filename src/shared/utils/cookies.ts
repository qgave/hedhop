export function parseCookies(header: string | null): Record<string, string> {
    if (!header) return {}
    const cookies: Record<string, string> = {}
    for (const chunk of header.split(';')) {
        const [key, ...val] = chunk.trim().split('=')
        if (key) cookies[key.trim()] = val.join('=').trim()
    }
    return cookies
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

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
    const parts = [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`]
    if (options.path) parts.push(`Path=${options.path}`)
    if (options.domain) parts.push(`Domain=${options.domain}`)
    if (options.httpOnly) parts.push('HttpOnly')
    if (options.secure) parts.push('Secure')
    if (options.sameSite) parts.push(`SameSite=${options.sameSite}`)
    if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`)
    if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`)
    return parts.join('; ')
}
