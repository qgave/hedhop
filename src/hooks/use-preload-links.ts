'use client'

import { useEffect } from 'react'
import { onPrefetchCacheInvalidated, prefetch } from '../navigation'

const isPrefetchableHref = (href: string): boolean => href.startsWith('/') && !href.startsWith('//')

class LinkPrefetcher {
    private observer: IntersectionObserver | null = null
    // ref-counted per element so one hook's cleanup doesn't unregister links another instance still uses
    private links = new Map<Element, number>()
    private active = new Set<Element>()
    private pending = new Set<Element>()
    private retryAfterInvalidation = new Set<Element>()
    private prefetched = new Set<string>()
    private subscribed = false

    register(el: Element) {
        const count = this.links.get(el) ?? 0
        this.links.set(el, count + 1)
        if (count > 0) return
        this.ensureObserver()
        this.observeTarget(el)
    }

    unregister(el: Element) {
        const count = this.links.get(el)
        if (count === undefined) return
        if (count > 1) {
            this.links.set(el, count - 1)
            return
        }
        this.stopObserving(el)
    }

    prune() {
        for (const element of [...this.links.keys()]) {
            if (!element.isConnected) this.stopObserving(element)
        }
    }

    private stopObserving(el: Element) {
        this.links.delete(el)
        this.pending.delete(el)
        this.retryAfterInvalidation.delete(el)
        this.unobserveTarget(el)
    }

    private unobserveTarget(el: Element) {
        this.active.delete(el)
        this.observer?.unobserve(el)
        this.disconnectIfIdle()
    }

    private observeTarget(el: Element) {
        if (!this.observer || this.active.has(el)) return
        this.active.add(el)
        this.observer.observe(el)
    }

    private disconnectIfIdle() {
        if (this.active.size === 0 && this.pending.size === 0 && this.observer) {
            this.observer.disconnect()
            this.observer = null
        }
    }

    private ensureObserver() {
        if (!this.subscribed) {
            this.subscribed = true
            onPrefetchCacheInvalidated(() => {
                this.prefetched.clear()
                for (const element of this.links.keys()) {
                    if (!element.isConnected) continue
                    if (this.pending.has(element)) {
                        this.retryAfterInvalidation.add(element)
                        continue
                    }
                    this.ensureObserver()
                    this.observeTarget(element)
                }
            })
        }
        if (this.observer || typeof IntersectionObserver === 'undefined') return

        this.observer = new IntersectionObserver(
            (entries) => {
                this.prune()
                for (const entry of entries) {
                    if (!entry.isIntersecting) continue

                    const target = entry.target
                    if (this.pending.has(target)) continue

                    const href = target.getAttribute('href')
                    if (!href || !isPrefetchableHref(href)) {
                        this.unobserveTarget(target)
                        continue
                    }
                    if (this.prefetched.has(href)) {
                        this.unobserveTarget(target)
                        continue
                    }

                    this.prefetched.add(href)
                    this.pending.add(target)
                    this.unobserveTarget(target)
                    void prefetch(href).then(
                        () => {
                            this.pending.delete(target)
                            if (
                                this.retryAfterInvalidation.delete(target) &&
                                target.isConnected &&
                                this.links.has(target)
                            ) {
                                this.ensureObserver()
                                this.observeTarget(target)
                                return
                            }
                            this.unobserveTarget(target)
                        },
                        () => {
                            this.pending.delete(target)
                            this.retryAfterInvalidation.delete(target)
                            // failed prefetch: let a later intersection retry
                            this.prefetched.delete(href)
                            if (target.isConnected && this.links.has(target)) {
                                this.ensureObserver()
                                this.observeTarget(target)
                            } else {
                                this.unobserveTarget(target)
                            }
                        }
                    )
                }
            },
            { rootMargin: '100px' }
        )
    }
}

const linkPrefetcher = new LinkPrefetcher()

type PreloadLinksOptions = {
    selector?: string
}

export const usePreloadLinks = ({ selector = 'a[href^="/"]' }: PreloadLinksOptions = {}): void => {
    useEffect(() => {
        if (typeof window === 'undefined' || !document.body) return

        const registered = new Set<Element>()
        const reconcile = () => {
            for (const element of registered) {
                if (element.isConnected) continue
                registered.delete(element)
                linkPrefetcher.unregister(element)
            }
            linkPrefetcher.prune()

            for (const element of document.querySelectorAll(selector)) {
                if (!element.isConnected || registered.has(element)) continue
                registered.add(element)
                linkPrefetcher.register(element)
            }
        }

        reconcile()
        if (typeof MutationObserver === 'undefined') {
            return () => {
                registered.forEach(element => linkPrefetcher.unregister(element))
                registered.clear()
            }
        }

        const observer = new MutationObserver(reconcile)
        observer.observe(document.body, { childList: true, subtree: true })

        return () => {
            observer.disconnect()
            registered.forEach(element => linkPrefetcher.unregister(element))
            registered.clear()
        }
    }, [selector])
}
