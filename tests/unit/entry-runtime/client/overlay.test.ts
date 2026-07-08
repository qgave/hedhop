import { describe, expect, it, vi } from 'vitest'
import { renderHydrationOverlay } from '../../../../src/entry-runtime/client/overlay'

const createDocument = (appRoot: { innerHTML: string } | null) => {
    const body = { innerHTML: '' }
    const doc = {
        body,
        getElementById: vi.fn((id: string) => id === 'eidra' ? appRoot : null),
    } as unknown as Document
    return { body, doc }
}

describe('renderHydrationOverlay', () => {
    it('renders an escaped error overlay inside #eidra', () => {
        const appRoot = { innerHTML: '' }
        const { body, doc } = createDocument(appRoot)

        renderHydrationOverlay(new Error('<boom> & "quote" \'single\''), doc)

        expect(appRoot.innerHTML).toContain('Hydration Error')
        expect(appRoot.innerHTML).toContain('&lt;boom&gt; &amp; &quot;quote&quot; &#039;single&#039;')
        expect(appRoot.innerHTML).not.toContain('<boom>')
        expect(appRoot.innerHTML).toContain('onclick="location.reload()"')
        expect(appRoot.innerHTML).toContain('Reload')
        expect(body.innerHTML).toBe('')
    })

    it('falls back to document.body when #eidra is missing', () => {
        const { body, doc } = createDocument(null)

        renderHydrationOverlay(new Error('boom'), doc)

        expect(body.innerHTML).toContain('Hydration Error')
        expect(body.innerHTML).toContain('boom')
    })

    it('renders a generic message for non-Error values', () => {
        const appRoot = { innerHTML: '' }
        const { doc } = createDocument(appRoot)

        renderHydrationOverlay('not an error', doc)

        expect(appRoot.innerHTML).toContain('<p>Unknown error</p>')
        expect(appRoot.innerHTML).toContain('<pre style="text-align:left;background:#f3f4f6;padding:1rem;border-radius:0.5rem;overflow:auto"></pre>')
    })
})
