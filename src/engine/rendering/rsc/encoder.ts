import type { ReactNode } from 'react'
import { StreamingSerializer } from './serializer'
import { Chunk, MAGIC, encodeHeader, join } from './transport'
import type { MetadataChunk } from './types'

const BUFFER_THRESHOLD = 1024

export class RSCEncoder {
    private id = 0

    async *encode(tree: ReactNode, meta?: MetadataChunk): AsyncGenerator<Uint8Array> {
        yield MAGIC

        if (meta) {
            const bytes = new TextEncoder().encode(JSON.stringify(meta))
            yield this.pack(Chunk.Metadata, bytes)
        }

        const serializer = new StreamingSerializer()
        const buffer: string[] = []
        let size = 0
        const encoder = new TextEncoder()

        for (const chunk of serializer.serialize(tree)) {
            buffer.push(chunk)
            size += chunk.length

            if (size > BUFFER_THRESHOLD) {
                yield this.pack(Chunk.Text, encoder.encode(buffer.join('')))
                buffer.length = 0
                size = 0
                await new Promise(r => setTimeout(r, 0))
            }
        }

        if (buffer.length) {
            yield this.pack(Chunk.Text, encoder.encode(buffer.join('')))
        }

        yield this.pack(Chunk.End, new Uint8Array(0))
    }

    private pack(type: Chunk, bytes: Uint8Array) {
        return join([encodeHeader({ type, id: this.id++, len: bytes.length }), bytes])
    }
}

export async function* encodeRSCStream(
    tree: ReactNode,
    meta?: MetadataChunk
): AsyncGenerator<Uint8Array> {
    yield* new RSCEncoder().encode(tree, meta)
}
