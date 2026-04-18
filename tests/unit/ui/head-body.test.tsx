import { AsyncLocalStorage } from 'node:async_hooks'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Head } from '../../../src/ui/Head'
import { Body } from '../../../src/ui/Body'
import { requestContext, setContextStorage } from '../../../src/request/context'

describe('Head and Body', () => {
    beforeAll(() => {
        setContextStorage(new AsyncLocalStorage())
    })

    afterAll(() => {
        setContextStorage({ getStore: () => undefined, run: (_, callback) => callback() })
    })

    it('renders metadata, nonce and route content', () => {
        const html = requestContext.run(
            {
                request: new Request('https://app.test/about'),
                config: { meta: { title: 'About', description: 'Desc', ogImage: '/og.png' } },
                component: <p>Page content</p>,
                params: { id: '42' },
                nonce: 'nonce-1',
            },
            () => renderToStaticMarkup(<><Head /><Body /></>)
        )

        expect(html).toContain('<title>About</title>')
        expect(html).toContain('name="description" content="Desc"')
        expect(html).toContain('property="og:image" content="/og.png"')
        expect(html).toContain('property="og:type" content="website"')
        expect(html).toContain('property="csp-nonce" content="nonce-1"')
        expect(html).toContain('id="eidra"')
        expect(html).toContain('Page content')
    })

    it('renders expanded SEO and social metadata', () => {
        const html = requestContext.run(
            {
                request: new Request('https://app.test/article'),
                config: {
                    meta: {
                        title: 'Article',
                        description: 'Article description',
                        ogTitle: 'OG Article',
                        ogDescription: 'OG description',
                        ogImage: '/og.png',
                        ogImageAlt: 'Article cover',
                        ogUrl: 'https://app.test/article',
                        type: 'article',
                        twitterCard: 'summary_large_image',
                        twitterSite: '@hedhop',
                        twitterCreator: '@author',
                        twitterTitle: 'Twitter Article',
                        twitterDescription: 'Twitter description',
                        twitterImage: '/twitter.png',
                        themeColor: '#0f172a',
                        keywords: 'framework, react',
                        canonical: 'https://app.test/article',
                        robots: 'index,follow',
                    },
                },
                component: <p>Article content</p>,
            },
            () => renderToStaticMarkup(<Head />)
        )

        expect(html).toContain('name="keywords" content="framework, react"')
        expect(html).toContain('name="theme-color" content="#0f172a"')
        expect(html).toContain('property="og:title" content="OG Article"')
        expect(html).toContain('property="og:description" content="OG description"')
        expect(html).toContain('property="og:image:alt" content="Article cover"')
        expect(html).toContain('property="og:url" content="https://app.test/article"')
        expect(html).toContain('property="og:type" content="article"')
        expect(html).toContain('name="twitter:card" content="summary_large_image"')
        expect(html).toContain('name="twitter:site" content="@hedhop"')
        expect(html).toContain('name="twitter:creator" content="@author"')
        expect(html).toContain('name="twitter:title" content="Twitter Article"')
        expect(html).toContain('name="twitter:description" content="Twitter description"')
        expect(html).toContain('name="twitter:image" content="/twitter.png"')
        expect(html).toContain('rel="canonical" href="https://app.test/article"')
        expect(html).toContain('name="robots" content="index,follow"')
    })

    it('resolves metadata fallbacks and the metadata alias', () => {
        const html = requestContext.run(
            {
                request: new Request('https://app.test/about'),
                config: { metadata: { title: 'Alias', description: 'Alias desc', type: 'article' } },
            },
            () => renderToStaticMarkup(<Head />)
        )

        expect(html).toContain('<title>Alias</title>')
        expect(html).toContain('property="og:title" content="Alias"')
        expect(html).toContain('property="og:description" content="Alias desc"')
        expect(html).toContain('property="og:type" content="article"')
        expect(html).not.toContain('twitter:')
    })

    it('derives a default Twitter card when only Twitter fields are present', () => {
        const withImage = requestContext.run(
            {
                request: new Request('https://app.test/about'),
                config: { meta: { title: 'About', description: 'Desc', twitterSite: '@hedhop', ogImage: '/og.png' } },
            },
            () => renderToStaticMarkup(<Head />)
        )
        expect(withImage).toContain('name="twitter:card" content="summary_large_image"')
        expect(withImage).toContain('name="twitter:title" content="About"')
        expect(withImage).toContain('name="twitter:image" content="/og.png"')

        const withoutImage = requestContext.run(
            {
                request: new Request('https://app.test/about'),
                config: { meta: { title: 'About' } },
            },
            () => renderToStaticMarkup(<Head />)
        )
        expect(withoutImage).not.toContain('twitter:')
    })
})
