const findHoldLength = (value: string, needle: string): number => {
    let hold = Math.min(needle.length - 1, value.length)
    while (hold > 0 && !needle.startsWith(value.slice(-hold))) hold--
    return hold
}

interface AttributeStripDrain {
    output: string
    rest: string
}

const drainAttribute = (pending: string, needle: string, final: boolean): AttributeStripDrain => {
    let remaining = pending
    let output = ''

    while (true) {
        const start = remaining.indexOf(needle)
        if (start === -1) {
            const hold = final ? 0 : findHoldLength(remaining, needle)
            const emitLength = remaining.length - hold
            return {
                output: output + remaining.slice(0, emitLength),
                rest: remaining.slice(emitLength),
            }
        }

        const endQuote = remaining.indexOf('"', start + needle.length)
        if (endQuote === -1) {
            const prefix = output + remaining.slice(0, start)
            if (final) return { output: prefix, rest: '' }
            return { output: prefix, rest: remaining.slice(start) }
        }

        output += remaining.slice(0, start)
        remaining = remaining.slice(endQuote + 1)
    }
}

/** Streaming HTML transform that strips an attribute (name + value), even when it's split across chunks. */
export const createAttributeStripTransform = (attribute: string): TransformStream<Uint8Array, Uint8Array> => {
    const needle = ` ${attribute}="`
    const decoder = new TextDecoder()
    const encoder = new TextEncoder()
    let pending = ''

    const emitDrained = (final: boolean, controller: TransformStreamDefaultController<Uint8Array>): void => {
        const drain = drainAttribute(pending, needle, final)
        pending = drain.rest
        if (drain.output) controller.enqueue(encoder.encode(drain.output))
    }

    return new TransformStream({
        transform: (chunk, controller) => {
            pending += decoder.decode(chunk, { stream: true })
            emitDrained(false, controller)
        },
        flush: (controller) => {
            pending += decoder.decode()
            emitDrained(true, controller)
        },
    })
}
