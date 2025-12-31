type LazyCallback = () => void

const callbacks = new WeakMap<Element, LazyCallback>()
let observer: IntersectionObserver | null = null

function getObserver() {
    if (!observer && typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver((entries) => {
            for (const e of entries) {
                if (!e.isIntersecting) continue
                callbacks.get(e.target)?.()
                callbacks.delete(e.target)
                observer?.unobserve(e.target)
            }
        }, { rootMargin: '200px' })
    }
    return observer
}

export function lazyObserve(el: Element, cb: LazyCallback): () => void {
    const obs = getObserver()
    if (!obs) {
        cb()
        return () => { }
    }
    callbacks.set(el, cb)
    obs.observe(el)
    return () => {
        callbacks.delete(el)
        obs.unobserve(el)
    }
}
