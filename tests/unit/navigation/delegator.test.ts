// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const navigate = vi.hoisted(() => vi.fn(async () => {}))
const prefetch = vi.hoisted(() => vi.fn(async () => {}))

vi.mock('../../../src/navigation/client', () => ({
    navigate,
    prefetch,
}))

let observerInstances: MockIntersectionObserver[] = []

class MockIntersectionObserver {
    readonly root = null
    readonly rootMargin = ''
    readonly thresholds: number[] = []
    readonly observe = vi.fn()
    readonly unobserve = vi.fn()
    readonly disconnect = vi.fn()
    readonly takeRecords = vi.fn(() => [])
    readonly callback: IntersectionObserverCallback
    readonly options?: IntersectionObserverInit

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.callback = callback
        this.options = options
        observerInstances.push(this)
    }
}

interface RegisteredListener {
    type: string
    listener: EventListenerOrEventListenerObject
    options?: boolean | AddEventListenerOptions
}

let registeredListeners: RegisteredListener[] = []

const loadDelegator = async () => {
    vi.resetModules()
    const { globalDelegator } = await import('../../../src/navigation/delegator')
    const { setLinkMeta } = await import('../../../src/navigation/intent')
    return { globalDelegator, setLinkMeta }
}

const createLink = (href: string, attributes: Record<string, string> = {}): HTMLAnchorElement => {
    const link = document.createElement('a')
    link.setAttribute('href', href)
    for (const [name, value] of Object.entries(attributes)) link.setAttribute(name, value)
    document.body.appendChild(link)
    return link
}

const dispatchClick = (target: Element, init: MouseEventInit = {}) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
    let preventedBeforeDefaultAction = false
    const onBubble = (bubbleEvent: Event) => {
        preventedBeforeDefaultAction = bubbleEvent.defaultPrevented
        // Suppress jsdom's unimplemented navigation after recording the delegator decision.
        bubbleEvent.preventDefault()
    }
    document.addEventListener('click', onBubble)
    target.dispatchEvent(event)
    document.removeEventListener('click', onBubble)
    return { event, preventedBeforeDefaultAction }
}

const dispatchHover = (target: Element): void => {
    target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
}

const intersectionEntry = (target: Element, isIntersecting: boolean): IntersectionObserverEntry =>
    ({ target, isIntersecting }) as IntersectionObserverEntry

beforeEach(() => {
    navigate.mockReset()
    navigate.mockResolvedValue(undefined)
    prefetch.mockReset()
    prefetch.mockResolvedValue(undefined)
    observerInstances = []
    registeredListeners = []
    document.body.innerHTML = ''
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver as unknown as typeof IntersectionObserver)

    const originalAddEventListener = document.addEventListener.bind(document)
    vi.spyOn(document, 'addEventListener').mockImplementation(
        (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
            if (listener) registeredListeners.push({ type, listener, options })
            originalAddEventListener(type, listener, options)
        }
    )
})

afterEach(() => {
    vi.unstubAllGlobals()
    for (const { type, listener, options } of registeredListeners) {
        document.removeEventListener(type, listener, options)
    }
    vi.restoreAllMocks()
    document.body.innerHTML = ''
})

describe('global delegator initialization', () => {
    it('initializes document listeners and the observer only once', async () => {
        const { globalDelegator } = await loadDelegator()

        globalDelegator.init()
        globalDelegator.init()

        expect(registeredListeners).toHaveLength(2)
        expect(registeredListeners[0]).toMatchObject({ type: 'click' })
        expect(registeredListeners[0].options).toBeUndefined()
        expect(registeredListeners[1]).toMatchObject({ type: 'mouseover', options: { passive: true } })
        expect(observerInstances).toHaveLength(1)
        expect(observerInstances[0].options).toEqual({ rootMargin: '50px' })
    })

    it('skips initialization when window is unavailable', async () => {
        vi.stubGlobal('window', undefined)
        const { globalDelegator } = await loadDelegator()

        expect(() => globalDelegator.init()).not.toThrow()
        expect(registeredListeners).toHaveLength(0)
        expect(observerInstances).toHaveLength(0)
    })

    it('initializes click and hover delegation when IntersectionObserver is unavailable', async () => {
        vi.stubGlobal('IntersectionObserver', undefined)
        const { globalDelegator } = await loadDelegator()
        const link = createLink('/no-observer')

        expect(() => globalDelegator.init()).not.toThrow()
        dispatchHover(link)
        expect(prefetch).toHaveBeenCalledWith('/no-observer')
    })

    it('skips initialization when document is unavailable', async () => {
        vi.stubGlobal('window', {})
        vi.stubGlobal('document', undefined)
        const { globalDelegator } = await loadDelegator()

        expect(() => globalDelegator.init()).not.toThrow()
        expect(registeredListeners).toHaveLength(0)
        expect(observerInstances).toHaveLength(0)
    })
})

describe('global delegator observation', () => {
    it('observes links registered after init and ignores duplicates', async () => {
        const { globalDelegator } = await loadDelegator()
        globalDelegator.init()
        const observer = observerInstances[0]
        const link = createLink('/lazy')

        globalDelegator.observe(link)
        globalDelegator.observe(link)

        expect(observer.observe).toHaveBeenCalledTimes(1)
        expect(observer.observe).toHaveBeenCalledWith(link)
    })

    it('ignores observe calls before init and allows observing the link after init', async () => {
        const { globalDelegator } = await loadDelegator()
        const link = createLink('/lazy')

        expect(() => globalDelegator.observe(link)).not.toThrow()
        expect(observerInstances).toHaveLength(0)

        globalDelegator.init()
        expect(observerInstances[0].observe).not.toHaveBeenCalled()

        globalDelegator.observe(link)
        expect(observerInstances[0].observe).toHaveBeenCalledTimes(1)
        expect(observerInstances[0].observe).toHaveBeenCalledWith(link)
    })
})

describe('global delegator click handling', () => {
    it('intercepts plain internal anchor clicks with default options', async () => {
        const { globalDelegator } = await loadDelegator()
        globalDelegator.init()
        const link = createLink('/notes')

        const { preventedBeforeDefaultAction } = dispatchClick(link)

        expect(preventedBeforeDefaultAction).toBe(true)
        expect(navigate).toHaveBeenCalledTimes(1)
        expect(navigate).toHaveBeenCalledWith('/notes', { replace: false, scroll: true })
    })

    it('intercepts clicks on descendants using the enclosing anchor', async () => {
        const { globalDelegator } = await loadDelegator()
        globalDelegator.init()
        const link = createLink('/notes')
        const icon = document.createElement('span')
        link.appendChild(icon)

        const { preventedBeforeDefaultAction } = dispatchClick(icon)

        expect(preventedBeforeDefaultAction).toBe(true)
        expect(navigate).toHaveBeenCalledTimes(1)
        expect(navigate).toHaveBeenCalledWith('/notes', { replace: false, scroll: true })
    })

    it('uses replace and scroll metadata from setLinkMeta', async () => {
        const { globalDelegator, setLinkMeta } = await loadDelegator()
        globalDelegator.init()
        const link = createLink('/docs')
        setLinkMeta(link, { replace: true, scroll: false })

        const { preventedBeforeDefaultAction } = dispatchClick(link)

        expect(preventedBeforeDefaultAction).toBe(true)
        expect(navigate).toHaveBeenCalledWith('/docs', { replace: true, scroll: false })
    })

    it('ignores modified, non-primary and default-prevented clicks', async () => {
        const { globalDelegator } = await loadDelegator()
        globalDelegator.init()
        const link = createLink('/notes')
        const ignoredInits: MouseEventInit[] = [
            { ctrlKey: true },
            { metaKey: true },
            { shiftKey: true },
            { altKey: true },
            { button: 1 },
            { button: 2 },
        ]

        for (const init of ignoredInits) {
            const { preventedBeforeDefaultAction } = dispatchClick(link, init)
            expect(preventedBeforeDefaultAction).toBe(false)
        }

        const prevented = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
        prevented.preventDefault()
        const preventSpy = vi.spyOn(prevented, 'preventDefault')
        link.dispatchEvent(prevented)
        expect(preventSpy).not.toHaveBeenCalled()
        expect(navigate).not.toHaveBeenCalled()
    })

    it('leaves target, download, external, scheme and hash links to the browser', async () => {
        const { globalDelegator } = await loadDelegator()
        globalDelegator.init()
        const links = [
            createLink('/file', { target: '_blank' }),
            createLink('/file', { download: '' }),
            createLink('/file', { rel: 'noopener external' }),
            createLink('https://example.com/page'),
            createLink('mailto:hello@example.com'),
            createLink('javascript:alert(1)'),
            createLink('#section'),
        ]

        for (const link of links) {
            const { preventedBeforeDefaultAction } = dispatchClick(link)
            expect(preventedBeforeDefaultAction).toBe(false)
        }
        expect(navigate).not.toHaveBeenCalled()
    })

    it('ignores clicks outside anchors', async () => {
        const { globalDelegator } = await loadDelegator()
        globalDelegator.init()
        const button = document.createElement('button')
        document.body.appendChild(button)

        const { preventedBeforeDefaultAction } = dispatchClick(button)

        expect(preventedBeforeDefaultAction).toBe(false)
        expect(navigate).not.toHaveBeenCalled()
    })
})

describe('global delegator hover prefetch', () => {
    it('prefetches a link only once, including hover from a descendant', async () => {
        const { globalDelegator } = await loadDelegator()
        globalDelegator.init()
        const link = createLink('/notes')
        const icon = document.createElement('span')
        link.appendChild(icon)

        dispatchHover(icon)
        dispatchHover(link)
        dispatchHover(icon)

        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(prefetch).toHaveBeenCalledWith('/notes')
    })

    it('respects prefetch:false metadata on hover', async () => {
        const { globalDelegator, setLinkMeta } = await loadDelegator()
        globalDelegator.init()
        const link = createLink('/skip')
        setLinkMeta(link, { prefetch: false })

        dispatchHover(link)
        dispatchHover(link)

        expect(prefetch).not.toHaveBeenCalled()
    })
})

describe('global delegator intersection prefetch', () => {
    it('prefetches visible links and unobserves them', async () => {
        const { globalDelegator } = await loadDelegator()
        globalDelegator.init()
        const observer = observerInstances[0]
        const link = createLink('/lazy')

        observer.callback([intersectionEntry(link, false)], observer as unknown as IntersectionObserver)
        expect(prefetch).not.toHaveBeenCalled()
        expect(observer.unobserve).not.toHaveBeenCalled()

        observer.callback([intersectionEntry(link, true)], observer as unknown as IntersectionObserver)
        expect(prefetch).toHaveBeenCalledTimes(1)
        expect(prefetch).toHaveBeenCalledWith('/lazy')
        expect(observer.unobserve).toHaveBeenCalledTimes(1)
        expect(observer.unobserve).toHaveBeenCalledWith(link)
    })

    it('skips visible links with prefetch:false metadata', async () => {
        const { globalDelegator, setLinkMeta } = await loadDelegator()
        globalDelegator.init()
        const observer = observerInstances[0]
        const link = createLink('/lazy')
        setLinkMeta(link, { prefetch: false })

        observer.callback([intersectionEntry(link, true)], observer as unknown as IntersectionObserver)

        expect(prefetch).not.toHaveBeenCalled()
    })
})
