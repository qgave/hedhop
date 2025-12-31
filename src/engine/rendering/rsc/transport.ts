export const PROTOCOL = 1
export const MAGIC = new Uint8Array([0x52, 0x53, 0x43, 0x01])

export const enum Chunk {
    Component = 0x01,
    Metadata = 0x02,
    Text = 0x03,
    End = 0xff,
}

export const enum Compression {
    None = 0x00,
    Gzip = 0x02,
}

export interface Header {
    type: Chunk
    id: number
    len: number
}

const OFF_TYPE = 0
const OFF_ID = 1
const OFF_LEN = 5

export function encodeHeader(h: Header) {
    const b = new ArrayBuffer(16)
    const v = new DataView(b)
    v.setUint8(OFF_TYPE, h.type)
    v.setUint32(OFF_ID, h.id, true)
    v.setUint32(OFF_LEN, h.len, true)
    return new Uint8Array(b)
}

export function decodeHeader(b: Uint8Array): Header {
    if (b.byteLength < 16) throw new Error(`header too short: ${b.byteLength}`)
    const v = new DataView(b.buffer, b.byteOffset)
    return {
        type: v.getUint8(OFF_TYPE),
        id: v.getUint32(OFF_ID, true),
        len: v.getUint32(OFF_LEN, true),
    }
}

export function checkHeader(b: Uint8Array) {
    if (b.byteLength < 4) return false
    return b[0] === MAGIC[0] && b[1] === MAGIC[1] && b[2] === MAGIC[2] && b[3] === MAGIC[3]
}

export function join(chunks: Uint8Array[]) {
    const len = chunks.reduce((a, c) => a + c.length, 0)
    const out = new Uint8Array(len)
    let off = 0
    for (const c of chunks) {
        out.set(c, off)
        off += c.length
    }
    return out
}
