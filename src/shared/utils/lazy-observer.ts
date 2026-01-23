type LazyCallback = () => void

interface LazyRegistration {
    cb: LazyCallback
}

const callbacks = new WeakMap<Element, LazyRegistration>()
let observer: IntersectionObserver | null = null

const getObserver = () => {
    if (!observer && typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver((entries) => {
            for (const e of entries) {
                if (!e.isIntersecting) continue
                const registration = callbacks.get(e.target)
                if (!registration) continue
                try {
                    registration.cb()
                } catch (error) {
                    console.error('[Hedhop] Lazy observer callback failed:', error)
                } finally {
                    // only drop this registration; the callback may have re-registered the same element while running
                    if (callbacks.get(e.target) === registration) {
                        callbacks.delete(e.target)
                        observer?.unobserve(e.target)
                    }
                }
            }
        }, { rootMargin: '200px' })
    }
    return observer
}

export const lazyObserve = (el: Element, cb: LazyCallback): () => void => {
    const obs = getObserver()
    if (!obs) {
        cb()
        return () => { }
    }
    const registration: LazyRegistration = { cb }
    callbacks.set(el, registration)
    obs.observe(el)
    let cleaned = false
    return () => {
        if (cleaned) return
        cleaned = true
        if (callbacks.get(el) === registration) {
            callbacks.delete(el)
            obs.unobserve(el)
        }
    }
}
