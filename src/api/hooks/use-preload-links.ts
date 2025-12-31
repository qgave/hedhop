'use client'

import { useEffect } from 'react'
import { prefetch } from '../../engine/router'

class LinkPrefetcher {
    private observer: IntersectionObserver | null = null
    private links = new Set<Element>()
    private prefetched = new Set<string>()

    register(el: Element) {
        if (this.links.has(el)) return
        this.links.add(el)
        this.ensureObserver()
        this.observer?.observe(el)
    }

    unregister(el: Element) {
        this.links.delete(el)
        this.observer?.unobserve(el)
    }

    private ensureObserver() {
        if (this.observer || typeof IntersectionObserver === 'undefined') return

        this.observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue

                    const href = (entry.target as HTMLAnchorElement).getAttribute('href')
                    if (!href || href.startsWith('http') || href.startsWith('#')) continue
                    if (this.prefetched.has(href)) continue

                    this.prefetched.add(href)
                    prefetch(href)
                    this.unregister(entry.target)
                }
            },
            { rootMargin: '100px' }
        )
    }
}

export const linkPrefetcher = new LinkPrefetcher()

export type PreloadLinksOptions = {
    selector?: string
}

export function usePreloadLinks({ selector = 'a[href^="/"]' }: PreloadLinksOptions = {}): void {
    useEffect(() => {
        if (typeof window === 'undefined') return

        const elements = document.querySelectorAll(selector)
        elements.forEach(el => linkPrefetcher.register(el))

        return () => elements.forEach(el => linkPrefetcher.unregister(el))
    }, [selector])
}


