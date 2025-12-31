import { navigate, prefetch } from './client'
import { createIntent, shouldIgnoreEvent } from '../../engine/router/intent'

class GlobalDelegator {
    private observer: IntersectionObserver | null = null
    private observed = new WeakSet<Element>()
    private initialized = false

    init() {
        if (this.initialized || typeof window === 'undefined') return

        document.addEventListener('click', this.handleClick, { capture: true })
        document.addEventListener('mouseover', this.handleHover, { passive: true })

        this.observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue
                const target = entry.target as HTMLAnchorElement
                const intent = createIntent(target, 'prefetch')
                if (intent?.prefetch) {
                    prefetch(intent.href)
                    this.observer?.unobserve(target)
                }
            }
        }, { rootMargin: '50px' })

        this.initialized = true
    }

    private handleClick = (e: MouseEvent) => {
        if (shouldIgnoreEvent(e)) return

        const link = (e.target as Element).closest('a[data-hedhop-link]')
        if (!link) return

        const intent = createIntent(link as HTMLAnchorElement)
        if (!intent) return

        e.preventDefault()
        navigate(intent.href, { replace: intent.type === 'replace', scroll: intent.scroll })
    }

    private handleHover = (e: MouseEvent) => {
        const link = (e.target as Element).closest('a[data-hedhop-link]')
        if (!link || this.observed.has(link)) return

        const intent = createIntent(link as HTMLAnchorElement, 'prefetch')
        if (intent?.prefetch) {
            prefetch(intent.href)
            this.observed.add(link)
        }
    }

    observe(element: HTMLAnchorElement) {
        if (this.observer && !this.observed.has(element)) {
            this.observer.observe(element)
            this.observed.add(element)
        }
    }
}

export const globalDelegator = new GlobalDelegator()
