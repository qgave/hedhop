import type { ReactNode } from 'react'
import { Deserializer } from './serializer'
import { Chunk, checkHeader, decodeHeader, MAGIC } from './transport'
import type { SerializedValue } from './types'

export async function decodeRSC(stream: ReadableStream<Uint8Array>) {
    const decoder = new RSCDecoder()
    return decoder.run(stream)
}

class RSCDecoder {
    private pending = new Uint8Array(0)
    private deserializer = new Deserializer()
    private static MAX_PENDING = 10 * 1024 * 1024

    async run(stream: ReadableStream<Uint8Array>) {
        const reader = stream.getReader()
        try {
            const header = await this.read(reader, MAGIC.length)
            if (!checkHeader(header)) throw new Error('invalid rsc header')

            const parts: string[] = []

            while (true) {
                const bytes = await this.read(reader, 16)
                if (bytes.length < 16) break

                const h = decodeHeader(bytes)
                const payload = h.len > 0 ? await this.read(reader, h.len) : new Uint8Array(0)

                if (h.type === Chunk.Text) {
                    parts.push(new TextDecoder().decode(payload))
                    continue
                }

                if (h.type === Chunk.End) {
                    const str = parts.join('')
                    const val = str ? JSON.parse(str) : null
                    return { tree: this.reconstruct(val) }
                }

                if (h.type === Chunk.Component) {
                    const str = new TextDecoder().decode(payload)
                    return { tree: this.reconstruct(JSON.parse(str)) }
                }
            }
            return { tree: null }
        } finally {
            reader.releaseLock()
        }
    }

    private reconstruct(data: unknown): ReactNode {
        return this.deserializer.deserialize(data as SerializedValue) as ReactNode
    }

    private async read(
        reader: ReadableStreamDefaultReader<Uint8Array>,
        n: number
    ): Promise<Uint8Array> {
        while (this.pending.length < n) {
            if (this.pending.length > RSCDecoder.MAX_PENDING) {
                throw new Error(`RSC payload exceeded ${RSCDecoder.MAX_PENDING / 1024 / 1024}MB limit`)
            }
            const { done, value } = await reader.read()
            if (done) break
            if (value) {
                const tmp = new Uint8Array(this.pending.length + value.length)
                tmp.set(this.pending)
                tmp.set(value, this.pending.length)
                this.pending = tmp
            }
        }
        const chunk = this.pending.slice(0, n)
        this.pending = this.pending.slice(n)
        return chunk
    }
}
