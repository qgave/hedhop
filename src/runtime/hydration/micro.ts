export interface Island {
    id: string
    element: HTMLElement
    component: () => Promise<unknown>
    strategy: HydrationStrategy
    props?: Record<string, unknown>
    hydrated: boolean
}

export type HydrationStrategy = 'eager' | 'visible' | 'idle' | 'interaction' | 'media'

export interface RuntimeOptions {
    debug?: boolean
}

const islands = new Map<string, Island>()
const observers = new Map<string, IntersectionObserver>()
const idleQueue: Island[] = []
let processing = false
let listening = false
let debug = false

function log(...args: unknown[]) {
    if (debug) console.log('[Hedhop]', ...args)
}

function hydrateIsland(island: Island): Promise<void> {
    if (island.hydrated) return Promise.resolve()
    island.hydrated = true

    const t0 = performance.now()
    return island.component()
        .then(() => log(`Hydrated ${island.id} in ${(performance.now() - t0).toFixed(1)}ms`))
        .catch(err => {
            island.hydrated = false
            console.error(`[Hedhop] Hydration failed: ${island.id}`, err)
        })
}

function hydrateOnVisible(island: Island) {
    if (!('IntersectionObserver' in window)) {
        hydrateIsland(island)
        return
    }

    const obs = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting)) {
            hydrateIsland(island)
            obs.disconnect()
        }
    }, { rootMargin: '50px' })

    obs.observe(island.element)
    observers.set(island.id, obs)
}

function hydrateOnIdle(island: Island) {
    idleQueue.push(island)
    processIdleQueue()
}

function processIdleQueue() {
    if (processing || idleQueue.length === 0) return

    const run = () => {
        const island = idleQueue.shift()
        if (!island) return

        processing = true
        hydrateIsland(island).finally(() => {
            processing = false
            if ('requestIdleCallback' in window) {
                requestIdleCallback(() => processIdleQueue())
            } else {
                setTimeout(processIdleQueue, 10)
            }
        })
    }

    if ('requestIdleCallback' in window) {
        requestIdleCallback(run)
    } else {
        setTimeout(run, 1)
    }
}

function handleInteraction(e: Event) {
    const target = e.target
    if (!(target instanceof Element)) return

    const el = target.closest('[data-hydrate="interaction"]')
    if (!el) return

    const id = el.getAttribute('data-island-id') || el.id
    const island = islands.get(id)
    if (island && !island.hydrated) hydrateIsland(island)
}

function bindEvents() {
    if (listening) return
    listening = true

    const events = ['click', 'touchstart', 'mouseover', 'focus']
    const opts = { capture: true, passive: true }
    events.forEach(ev => document.addEventListener(ev, handleInteraction, opts))
}

function schedule(island: Island) {
    switch (island.strategy) {
        case 'eager':
        case 'media':
            hydrateIsland(island)
            break
        case 'visible':
            hydrateOnVisible(island)
            break
        case 'idle':
            hydrateOnIdle(island)
            break
    }
}

export function register(island: Omit<Island, 'hydrated'>) {
    const full: Island = { ...island, hydrated: false }
    islands.set(full.id, full)
    log(`Registered: ${full.id} (${full.strategy})`)
    schedule(full)
}

export function getIsland(id: string): Island | undefined {
    return islands.get(id)
}

export function getIslands(): Island[] {
    return [...islands.values()]
}

export function getStats() {
    const list = getIslands()
    const hydrated = list.filter(i => i.hydrated).length
    return {
        total: list.length,
        hydrated,
        pending: list.length - hydrated,
        byStrategy: list.reduce((acc, i) => {
            acc[i.strategy] = (acc[i.strategy] || 0) + 1
            return acc
        }, {} as Record<HydrationStrategy, number>)
    }
}

export function init(options: RuntimeOptions = {}) {
    debug = options.debug ?? false
    bindEvents()
    log('Initialized')
}

export function cleanup() {
    observers.forEach(o => o.disconnect())
    observers.clear()
    islands.clear()
    idleQueue.length = 0
    processing = false
}

export function discoverIslands(options?: {
    root?: Element
    componentLoader?: (id: string) => Promise<unknown>
}) {
    const root = options?.root ?? document.body
    const elements = root.querySelectorAll('[data-island="true"]')

    for (const el of elements) {
        const id = el.getAttribute('data-island-id') || `island-${Math.random().toString(36).slice(2)}`
        const strategy = (el.getAttribute('data-hydrate') || 'visible') as HydrationStrategy
        const propsAttr = el.getAttribute('data-island-props')

        let props: Record<string, unknown> = {}
        if (propsAttr) {
            try { props = JSON.parse(atob(propsAttr)) } catch { }
        }

        const componentPath = el.getAttribute('data-island-component')
        const loader = options?.componentLoader ?? (async () => {
            if (componentPath) return import(/* @vite-ignore */ componentPath)
            return null
        })

        register({
            id,
            element: el as HTMLElement,
            component: () => loader(componentPath || id),
            strategy,
            props
        })
    }
}

export function hydrateFromDOM(options?: RuntimeOptions & {
    componentLoader?: (id: string) => Promise<unknown>
}) {
    init(options)

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => discoverIslands({ componentLoader: options?.componentLoader }))
    } else {
        discoverIslands({ componentLoader: options?.componentLoader })
    }
}

export class MicroRuntime {
    constructor(options: RuntimeOptions = {}) {
        init(options)
    }

    registerIsland(island: Omit<Island, 'hydrated'>) {
        register(island)
    }

    getStats() {
        return getStats()
    }

    getIslands() {
        return getIslands()
    }

    cleanup() {
        cleanup()
    }
}

let runtime: MicroRuntime | null = null

export function getRuntime(options?: RuntimeOptions): MicroRuntime {
    return runtime ??= new MicroRuntime(options)
}

export function initRuntime(options?: RuntimeOptions): MicroRuntime {
    runtime = new MicroRuntime(options)
    return runtime
}
