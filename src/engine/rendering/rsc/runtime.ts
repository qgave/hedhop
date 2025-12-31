import type { ReactNode } from 'react'
import { RSCEncoder } from './encoder'
import { Compression } from './transport'

export interface RSCStreamOptions {
    compression?: Compression
}

export function createRSCStream(tree: ReactNode, opts: RSCStreamOptions = {}) {
    const encoder = new RSCEncoder()
    const it = encoder.encode(tree)

    let stream = new ReadableStream({
        async pull(c) {
            const { done, value } = await it.next()
            if (done) c.close()
            else c.enqueue(value)
        },
    })

    if (opts.compression === Compression.Gzip) {
        stream = stream.pipeThrough(new CompressionStream('gzip'))
    }

    return stream
}
