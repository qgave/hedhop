'use client'

import { navigate, prefetch } from './client'
import { createIntent, shouldIgnoreEvent } from './intent'

class GlobalDelegator {
    private observer: IntersectionObserver | null = null
    private observed = new WeakSet<Element>()
    private initialized = false

    init() {
        if (this.initialized || typeof window === 'undefined' || typeof document === 'undefined') return

        document.addEventListener('click', this.handleClick)
        document.addEventListener('mouseover', this.handleHover, { passive: true })

        if (typeof IntersectionObserver !== 'undefined') {
            this.observer = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue
                    const target = entry.target as HTMLAnchorElement
                    const intent = createIntent(target, 'prefetch')
                    if (intent?.prefetch) {
                        void prefetch(intent.href).catch(() => {})
                        this.observer?.unobserve(target)
                    }
                }
            }, { rootMargin: '50px' })
        }

        this.initialized = true
    }

    private handleClick = (e: MouseEvent) => {
        if (shouldIgnoreEvent(e)) return
        if (!(e.target instanceof Element)) return

        const link = e.target.closest('a[href]')
        if (!link) return

        const intent = createIntent(link as HTMLAnchorElement)
        if (!intent) return

        e.preventDefault()
        void navigate(intent.href, { replace: intent.type === 'replace', scroll: intent.scroll }).catch((error) => {
            console.error('[Hedhop] Navigation failed:', error)
        })
    }

    private handleHover = (e: MouseEvent) => {
        if (!(e.target instanceof Element)) return
        const link = e.target.closest('a[href]')
        if (!link || this.observed.has(link)) return

        const intent = createIntent(link as HTMLAnchorElement, 'prefetch')
        if (intent?.prefetch) {
            void prefetch(intent.href).catch(() => {})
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
