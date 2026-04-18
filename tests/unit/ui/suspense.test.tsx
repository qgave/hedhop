import type { HTMLAttributes, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StreamBoundary } from '../../../src/ui/Suspense'

describe('StreamBoundary', () => {
    it('renders a plain Suspense boundary by default', () => {
        const html = renderToStaticMarkup(
            <StreamBoundary fallback={<span>loading</span>}>
                <p>child</p>
            </StreamBoundary>
        )

        expect(html).toBe('<p>child</p>')
        expect(html).not.toContain('display:contents')
    })

    it('keeps wrapper props when a wrapper is needed', () => {
        const html = renderToStaticMarkup(
            <StreamBoundary className="box" fallback={<span>loading</span>}>
                <p>child</p>
            </StreamBoundary>
        )

        expect(html).toContain('class="box"')
        expect(html).toContain('style="display:contents"')
        expect(html).not.toContain('data-')
    })

    it('renders a section when as="section" and preserves props', () => {
        const html = renderToStaticMarkup(
            <StreamBoundary
                as="section"
                id="panel"
                className="box"
                data-role="region"
                fallback={<span>loading</span>}
            >
                <p>child</p>
            </StreamBoundary>
        )

        expect(html.startsWith('<section')).toBe(true)
        expect(html).toContain('id="panel"')
        expect(html).toContain('class="box"')
        expect(html).toContain('data-role="region"')
        expect(html).toContain('style="display:contents"')
        expect(html).toContain('<p>child</p>')
        expect(html).not.toContain('loading')
    })

    it('passes style and props to a custom wrapper component', () => {
        let seen: HTMLAttributes<HTMLElement> | undefined
        const Wrapper = ({ children, ...props }: HTMLAttributes<HTMLElement> & { children?: ReactNode }) => {
            seen = props
            return (
                <article data-custom {...props}>
                    {children}
                </article>
            )
        }
        const html = renderToStaticMarkup(
            <StreamBoundary
                as={Wrapper}
                id="custom"
                className="box"
                aria-label="Panel"
                fallback={<span>loading</span>}
            >
                <p>child</p>
            </StreamBoundary>
        )

        expect(seen?.id).toBe('custom')
        expect(seen?.className).toBe('box')
        expect(seen?.['aria-label']).toBe('Panel')
        expect(seen?.style).toEqual({ display: 'contents' })
        expect(html).toContain('<article')
        expect(html).toContain('data-custom')
        expect(html).toContain('id="custom"')
        expect(html).toContain('class="box"')
        expect(html).toContain('aria-label="Panel"')
        expect(html).toContain('<p>child</p>')
    })

    it('merges caller styles without losing display:contents', () => {
        const html = renderToStaticMarkup(
            <StreamBoundary as="section" style={{ color: 'red' }} fallback={null}>
                <p>child</p>
            </StreamBoundary>
        )
        expect(html).toContain('display:contents')
        expect(html).toContain('color:red')
    })

    it('renders a wrapper when only style is provided and keeps display:contents invariant', () => {
        const html = renderToStaticMarkup(
            <StreamBoundary style={{ color: 'red', display: 'grid' }} fallback={null}>
                <p>child</p>
            </StreamBoundary>
        )
        expect(html).toContain('<div')
        expect(html).toContain('color:red')
        expect(html).toContain('display:contents')
        expect(html).not.toContain('display:grid')
    })

    it('renders when the fallback prop is omitted', () => {
        const plain = renderToStaticMarkup(
            <StreamBoundary>
                <p>plain child</p>
            </StreamBoundary>
        )
        expect(plain).toContain('<p>plain child</p>')

        const wrapped = renderToStaticMarkup(
            <StreamBoundary className="box">
                <p>wrapped child</p>
            </StreamBoundary>
        )
        expect(wrapped).toContain('<p>wrapped child</p>')
        expect(wrapped).toContain('class="box"')
        expect(wrapped).toContain('display:contents')
    })
})
