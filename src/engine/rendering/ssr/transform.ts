const DOCTYPE = new TextEncoder().encode('<!DOCTYPE html>')
const PRELOAD_REGEX = /(<link\s+[^>]*rel=["']preload["'][^>]*)\s+as=["']stylesheet["']/gi

function findSafeFlushPoint(buf: string): number {
    const lastClose = buf.lastIndexOf('>')
    if (lastClose === -1) return 0
    return lastClose + 1
}

function fixPreload(txt: string): string {
    return txt.replace(PRELOAD_REGEX, '$1 as="style"')
}

export function createDoctypeTransform(): TransformStream<Uint8Array, Uint8Array> {
    let first = true
    let pending = ''
    const dec = new TextDecoder()
    const enc = new TextEncoder()

    return new TransformStream({
        transform(chunk, ctrl) {
            pending += dec.decode(chunk, { stream: true })
            const safeIdx = findSafeFlushPoint(pending)

            if (safeIdx === 0) return

            let ready = pending.slice(0, safeIdx)
            pending = pending.slice(safeIdx)

            if (ready.includes('rel="preload"') || ready.includes("rel='preload'")) {
                ready = fixPreload(ready)
            }

            if (first) {
                first = false
                if (!ready.trimStart().toLowerCase().startsWith('<!doctype')) ctrl.enqueue(DOCTYPE)
            }

            ctrl.enqueue(enc.encode(ready))
        },
        flush(ctrl) {
            if (!pending) return

            let final = fixPreload(pending)

            if (first && !final.trimStart().toLowerCase().startsWith('<!doctype')) {
                ctrl.enqueue(DOCTYPE)
            }

            ctrl.enqueue(enc.encode(final))
        }
    })
}
