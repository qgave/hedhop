import type { MwCtx } from '../../api/types/index'
import type { Middleware } from './pipeline'

interface RateLimitConfig {
    windowMs: number
    max: number
    keyGenerator?: (ctx: MwCtx) => string
    storage?: RateLimitStorage
}

interface RateLimitStorage {
    increment(key: string): Promise<number>
    reset(key: string): Promise<void>
}

class MemoryStorage implements RateLimitStorage {
    private hits = new Map<string, number>()
    private resetTime = new Map<string, number>()

    constructor(private windowMs: number) {
        const timer = setInterval(() => this.cleanup(), 60000)
        if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
            (timer as any).unref()
        }
    }

    async increment(key: string): Promise<number> {
        const now = Date.now()
        const resetAt = this.resetTime.get(key) || 0

        if (now > resetAt) {
            this.hits.set(key, 1)
            this.resetTime.set(key, now + this.windowMs)
            return 1
        }

        const count = (this.hits.get(key) || 0) + 1
        this.hits.set(key, count)
        return count
    }

    async reset(key: string): Promise<void> {
        this.hits.delete(key)
        this.resetTime.delete(key)
    }

    private cleanup() {
        const now = Date.now()
        for (const [key, time] of this.resetTime) {
            if (now > time) {
                this.hits.delete(key)
                this.resetTime.delete(key)
            }
        }
    }
}

export function rateLimit(config: RateLimitConfig): Middleware {
    const storage = config.storage || new MemoryStorage(config.windowMs)
    const keyGen = config.keyGenerator || ((ctx) => ctx.pathname)

    return async (ctx, next) => {
        const key = keyGen(ctx)
        const current = await storage.increment(key)

        if (current > config.max) {
            throw new Error('Too Many Requests')
        }

        await next()
    }
}
