export interface HeadScriptOptions {
    src: string
    nonce?: string
}

const HEAD_CLOSE = '</head>'

const encodeAttribute = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')

export const createHeadScriptMarkup = ({ src, nonce }: HeadScriptOptions): string =>
    `<script type="module" src="${encodeAttribute(src)}"${nonce ? ` nonce="${encodeAttribute(nonce)}"` : ''}></script>`

export const createHeadScriptTransform = ({ src, nonce }: HeadScriptOptions): TransformStream<Uint8Array, Uint8Array> => {
    const decoder = new TextDecoder()
    const encoder = new TextEncoder()
    const script = createHeadScriptMarkup({ src, nonce })
    let pending = ''
    let inserted = false

    const flushText = (controller: TransformStreamDefaultController<Uint8Array>, text: string): void => {
        if (text) controller.enqueue(encoder.encode(text))
    }

    return new TransformStream({
        transform: (chunk, controller) => {
            const text = decoder.decode(chunk, { stream: true })
            if (inserted) {
                flushText(controller, text)
                return
            }

            pending += text
            const index = pending.indexOf(HEAD_CLOSE)
            if (index === -1) {
                if (pending.length > HEAD_CLOSE.length) {
                    const emitLength = pending.length - HEAD_CLOSE.length
                    const emit = pending.slice(0, emitLength)
                    pending = pending.slice(emitLength)
                    flushText(controller, emit)
                }
                return
            }

            const emit = pending.slice(0, index) + script + pending.slice(index)
            pending = ''
            inserted = true
            flushText(controller, emit)
        },

        flush: (controller) => {
            const rest = decoder.decode()
            if (inserted) {
                flushText(controller, rest)
                return
            }

            pending += rest
            const index = pending.indexOf(HEAD_CLOSE)
            const emit = index === -1
                ? pending + script
                : pending.slice(0, index) + script + pending.slice(index)
            flushText(controller, emit)
        },
    })
}
