import type { RefObject } from 'react'
import type { HydrationStrategy } from './micro'
import { lazyObserve } from '../../shared/utils/lazy-observer'

export type StrategyHandler = (
    load: () => void,
    ref: RefObject<HTMLElement | null>
) => void | (() => void)

const BUILTIN_STRATEGIES: [string, StrategyHandler][] = [
    ['eager', load => load()],

    ['visible', (load, ref) => {
        if (!ref.current) return
        return lazyObserve(ref.current, load)
    }],

    ['idle', load => {
        if (typeof requestIdleCallback !== 'undefined') {
            const h = requestIdleCallback(() => load(), { timeout: 2000 })
            return () => cancelIdleCallback(h)
        }
        const t = setTimeout(load, 1)
        return () => clearTimeout(t)
    }],

    ['interaction', (load, ref) => {
        if (!ref.current) return
        const el = ref.current
        const evts = ['click', 'touchstart', 'mouseenter', 'focus'] as const
        const trigger = () => {
            load()
            evts.forEach(e => el.removeEventListener(e, trigger))
        }
        evts.forEach(e => el.addEventListener(e, trigger, { passive: true, once: true }))
        return () => evts.forEach(e => el.removeEventListener(e, trigger))
    }]
]

const strategies = new Map<string, StrategyHandler>(BUILTIN_STRATEGIES)

export const registerHydrationStrategy = (name: string, handler: StrategyHandler) => {
    if (!name || typeof handler !== 'function') return
    strategies.set(name, handler)
}

export const getHydrationStrategy = (name: string): StrategyHandler | undefined => {
    if (!name) return undefined
    return strategies.get(name)
}

