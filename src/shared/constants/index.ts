export const VERSION = '0.2.0'
export const PREFETCH_CACHE_TTL = 30_000
export const SESSION_COOKIE_NAME = 'hedhop_session'
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60
export const RSC_HEADERS = { META: 'X-Hedhop-Meta', REDIRECT: 'X-Hedhop-Redirect', SSR_STRATEGY: 'X-Hedhop-SSR' } as const
