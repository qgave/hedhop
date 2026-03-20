import { randomBytes, createHash } from 'node:crypto'
import { readCookie, serializeCookie } from '../shared/utils/cookies'
import { isProduction } from './environment'

export const SESSION_COOKIE_BASE = 'hedhop_session'
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60

export interface SessionCookieOptions {
    secure?: boolean
    maxAge?: number
    sameSite?: 'Lax' | 'Strict'
    name?: string
}

export const sessionCookieName = (secure: boolean = isProduction()): string =>
    secure ? `__Host-${SESSION_COOKIE_BASE}` : SESSION_COOKIE_BASE

export const generateSessionToken = (): string => randomBytes(32).toString('base64url')

export const hashSessionToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export const readSessionToken = (request: Request, options: SessionCookieOptions = {}): string | undefined => {
    const header = request.headers.get('cookie')
    if (!header) return undefined

    const secure = options.secure ?? isProduction()
    const name = options.name ?? sessionCookieName(secure)
    return readCookie(header, name)
}

export const createSessionCookie = (token: string, options: SessionCookieOptions = {}): string => {
    const secure = options.secure ?? isProduction()
    const name = options.name ?? sessionCookieName(secure)
    const maxAge = options.maxAge ?? SESSION_MAX_AGE
    const sameSite = options.sameSite ?? 'Lax'

    if (sameSite !== 'Lax' && sameSite !== 'Strict') {
        throw new TypeError(`Invalid session sameSite: ${String(sameSite)}`)
    }

    return serializeCookie(name, token, {
        path: '/',
        httpOnly: true,
        secure,
        sameSite,
        maxAge,
    })
}

export const expireSessionCookie = (options: SessionCookieOptions = {}): string =>
    createSessionCookie('', { ...options, maxAge: 0 })
