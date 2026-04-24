import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Image } from '../../../src/ui/Image'

describe('Image', () => {
    it('renders the source during SSR for lazy images', () => {
        const html = renderToStaticMarkup(<Image src="/image.png" alt="A cat" />)

        expect(html).toContain('src="/image.png"')
        expect(html).toContain('alt="A cat"')
        expect(html).toContain('loading="lazy"')
    })

    it('does not set native lazy loading for priority images', () => {
        const html = renderToStaticMarkup(<Image src="/hero.png" alt="Hero" priority />)

        expect(html).toContain('src="/hero.png"')
        expect(html).not.toContain('loading="lazy"')
        expect(html).toMatch(/fetchpriority="high"/i)
    })

    it('keeps the real image visible during SSR when a blur placeholder is present', () => {
        const html = renderToStaticMarkup(<Image src="/full.png" alt="Cat" blur="/tiny.png" />)

        expect(html).toContain('src="/full.png"')
        expect(html).toContain('src="/tiny.png"')
        expect(html).not.toMatch(/src="\/full\.png"[^>]*style="[^"]*opacity:\s*0/)
    })
})
