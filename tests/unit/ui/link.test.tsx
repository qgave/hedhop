import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Link } from '../../../src/ui/Link'

describe('Link', () => {
    it('renders a plain anchor without framework data attributes', () => {
        const html = renderToStaticMarkup(<Link href="/about" scroll={false}>About</Link>)
        expect(html).toBe('<a href="/about">About</a>')
    })
})
