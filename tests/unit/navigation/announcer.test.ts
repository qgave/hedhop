import { afterEach, describe, expect, it, vi } from 'vitest'

const createFakeElement = () => {
    const attributes = new Map<string, string>()
    return {
        id: '',
        textContent: '',
        style: { cssText: '' },
        attributes,
        setAttribute: vi.fn((name: string, value: string) => {
            attributes.set(name, value)
        }),
    }
}

afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
})

describe('announceRoute', () => {
    it('does nothing without a document', async () => {
        const { announceRoute } = await import('../../../src/navigation/announcer')
        vi.stubGlobal('document', undefined)
        expect(() => announceRoute('/notes')).not.toThrow()
    })

    it('creates an accessible live region and announces the title', async () => {
        const { announceRoute } = await import('../../../src/navigation/announcer')
        const created = createFakeElement()
        const body = { appendChild: vi.fn((element: unknown) => element) }
        const documentLike = {
            title: 'Notes',
            body,
            getElementById: vi.fn(() => null),
            createElement: vi.fn(() => created),
        }
        vi.stubGlobal('document', documentLike)

        let frame: FrameRequestCallback | undefined
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frame = callback
            return 1
        })

        announceRoute('/notes')
        expect(documentLike.getElementById).toHaveBeenCalledWith('hedhop-route-announcer')
        expect(documentLike.createElement).toHaveBeenCalledWith('div')
        expect(created.id).toBe('hedhop-route-announcer')
        expect(created.attributes.get('aria-live')).toBe('polite')
        expect(created.attributes.get('aria-atomic')).toBe('true')
        expect(created.style.cssText).toContain('position:absolute')
        expect(body.appendChild).toHaveBeenCalledWith(created)

        expect(frame).toBeTypeOf('function')
        frame?.(0)
        expect(created.textContent).toBe('Notes')
    })

    it('reuses an existing announcer and falls back to the pathname', async () => {
        const { announceRoute } = await import('../../../src/navigation/announcer')
        const existing = createFakeElement()
        existing.id = 'hedhop-route-announcer'
        const documentLike = {
            title: '',
            body: { appendChild: vi.fn() },
            getElementById: vi.fn(() => existing),
            createElement: vi.fn(() => createFakeElement()),
        }
        vi.stubGlobal('document', documentLike)

        let frame: FrameRequestCallback | undefined
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frame = callback
            return 1
        })

        announceRoute('/fallback')
        expect(documentLike.createElement).not.toHaveBeenCalled()
        expect(documentLike.body.appendChild).not.toHaveBeenCalled()
        frame?.(0)
        expect(existing.textContent).toBe('/fallback')
    })
})
