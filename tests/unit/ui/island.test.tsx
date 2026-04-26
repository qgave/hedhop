import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Island } from '../../../src/ui/Island'

describe('Island', () => {
    it('renders without data attributes or a serialized props script', () => {
        const html = renderToStaticMarkup(
            <Island id="cart" strategy="visible" props={{ count: 1 }}>
                fallback
            </Island>
        )

        expect(html).toContain('id="cart"')
        expect(html).not.toContain('data-')
        expect(html).toContain('fallback')
        expect(html).not.toContain('<script')
    })

    it('renders a direct function component', () => {
        const Greeting = ({ name }: { name: string }) => <p>Hello {name}</p>
        const html = renderToStaticMarkup(<Island component={Greeting} props={{ name: 'Ada' }} />)

        expect(html).toContain('Hello Ada')
    })

    it('rejects unknown hydration strategies during SSR', () => {
        expect(() => renderToStaticMarkup(
            <Island strategy="typo">fallback</Island>
        )).toThrow(/Unknown hydration strategy/)
    })

    it('renders a plain div when no id or component is provided', () => {
        const html = renderToStaticMarkup(<Island>fallback</Island>)
        expect(html).toBe('<div>fallback</div>')
    })
})
