import { describe, expect, it } from 'vitest'
import { route } from '../../../src/router/define'
import { buildFlatRoutes } from '../../../src/router/plan'
import type { Route } from '../../../src/types'

const summarize = (routes: Route[], availableModules: string[]) =>
    buildFlatRoutes({ routes }, availableModules).map((planned) => ({
        path: planned.path,
        page: planned.pagePath,
    }))

describe('buildFlatRoutes mounts', () => {
    const docsModules = [
        '/src/pages/docs/index.tsx',
        '/src/pages/docs/guide/index.tsx',
        '/src/pages/docs/[id].tsx',
        '/src/pages/docs/foo/index.tsx',
        '/src/pages/docs2/index.tsx',
    ]

    it('expands a root mount with index, nested index, params and nested index routes', () => {
        expect(summarize([route('/').mount('pages/docs')], docsModules)).toEqual([
            { path: '/', page: 'pages/docs/index' },
            { path: '/guide', page: 'pages/docs/guide/index' },
            { path: '/:id', page: 'pages/docs/[id]' },
            { path: '/foo', page: 'pages/docs/foo/index' },
        ])
    })

    it('normalizes mount directories with leading slash, src prefix, @/ and trailing slash', () => {
        const variants = [
            'pages/docs',
            '/pages/docs',
            'src/pages/docs',
            '/src/pages/docs',
            '@/pages/docs',
            '@/src/pages/docs',
            'pages/docs/',
            '/src/pages/docs/',
        ]
        const modules = [
            '/src/pages/docs/index.tsx',
            '/src/pages/docs/guide/index.tsx',
        ]
        const expectedPrefixed = [
            { path: '/docs', page: 'pages/docs/index' },
            { path: '/docs/guide', page: 'pages/docs/guide/index' },
        ]
        const expectedRoot = [
            { path: '/', page: 'pages/docs/index' },
            { path: '/guide', page: 'pages/docs/guide/index' },
        ]

        for (const mountDir of variants) {
            expect(summarize([route('/docs').mount(mountDir)], modules)).toEqual(expectedPrefixed)
            expect(summarize([route('/').mount(mountDir)], modules)).toEqual(expectedRoot)
        }
    })

    it('strips every supported module extension from mounted routes', () => {
        const modules = [
            '/src/pages/docs/index.ts',
            '/src/pages/docs/guide.tsx',
            '/src/pages/docs/notes.js',
            '/src/pages/docs/faq.jsx',
        ]
        expect(summarize([route('/docs').mount('pages/docs')], modules)).toEqual([
            { path: '/docs', page: 'pages/docs/index' },
            { path: '/docs/guide', page: 'pages/docs/guide' },
            { path: '/docs/notes', page: 'pages/docs/notes' },
            { path: '/docs/faq', page: 'pages/docs/faq' },
        ])
    })

    it('does not include sibling directories whose names share the mount prefix', () => {
        const modules = [
            '/src/pages/docs/index.tsx',
            '/src/pages/docs/guide/index.tsx',
            '/src/pages/docs-extra/index.tsx',
            '/src/pages/docsomething/index.tsx',
            '/src/pages/docs2/index.tsx',
            '/src/pages/other/docs/index.tsx',
        ]
        expect(summarize([route('/docs').mount('pages/docs')], modules)).toEqual([
            { path: '/docs', page: 'pages/docs/index' },
            { path: '/docs/guide', page: 'pages/docs/guide/index' },
        ])
    })
})
