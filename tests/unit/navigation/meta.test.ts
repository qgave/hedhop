// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { updateDocumentMeta } from '../../../src/navigation/meta'

const getMetaContent = (attribute: 'name' | 'property', value: string): string | null =>
    document.head.querySelector(`meta[${attribute}="${value}"]`)?.getAttribute('content') ?? null

const getCanonicalLink = (): HTMLLinkElement | null =>
    document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')

beforeEach(() => {
    document.title = ''
    document.head.innerHTML = ''
})

afterEach(() => {
    document.title = ''
    document.head.innerHTML = ''
})

describe('updateDocumentMeta', () => {
    it('creates and updates document metadata tags', () => {
        updateDocumentMeta({
            title: 'Title A',
            description: 'Desc A',
            ogImage: '/og.png',
            canonical: '/a',
            robots: 'index',
        })

        expect(document.title).toBe('Title A')
        expect(getMetaContent('name', 'description')).toBe('Desc A')
        expect(getMetaContent('property', 'og:image')).toBe('/og.png')
        expect(getMetaContent('property', 'og:type')).toBe('website')
        expect(getMetaContent('name', 'robots')).toBe('index')
        expect(getCanonicalLink()?.getAttribute('href')).toBe('/a')
    })

    it('removes stale tags absent from the next page', () => {
        updateDocumentMeta({
            title: 'Title A',
            description: 'Desc A',
            ogImage: '/og.png',
            canonical: '/a',
            robots: 'index',
        })
        updateDocumentMeta({ title: 'Title B' })

        expect(document.title).toBe('Title B')
        expect(document.head.querySelector('meta[name="description"]')).toBeNull()
        expect(document.head.querySelector('meta[property="og:description"]')).toBeNull()
        expect(document.head.querySelector('meta[property="og:image"]')).toBeNull()
        expect(document.head.querySelector('meta[name="robots"]')).toBeNull()
        expect(getCanonicalLink()).toBeNull()
        expect(getMetaContent('property', 'og:title')).toBe('Title B')
    })

    it('updates expanded SEO and social tags and removes them on the next page', () => {
        updateDocumentMeta({
            title: 'Article',
            description: 'Description',
            ogImage: '/og.png',
            ogImageAlt: 'Cover',
            ogUrl: 'https://app.test/article',
            type: 'article',
            twitterCard: 'summary_large_image',
            twitterSite: '@hedhop',
            twitterCreator: '@author',
            twitterTitle: 'Twitter title',
            twitterDescription: 'Twitter description',
            twitterImage: '/twitter.png',
            themeColor: '#0f172a',
            keywords: 'one, two',
        })

        expect(getMetaContent('property', 'og:image:alt')).toBe('Cover')
        expect(getMetaContent('property', 'og:url')).toBe('https://app.test/article')
        expect(getMetaContent('property', 'og:type')).toBe('article')
        expect(getMetaContent('name', 'twitter:card')).toBe('summary_large_image')
        expect(getMetaContent('name', 'twitter:site')).toBe('@hedhop')
        expect(getMetaContent('name', 'twitter:creator')).toBe('@author')
        expect(getMetaContent('name', 'twitter:title')).toBe('Twitter title')
        expect(getMetaContent('name', 'twitter:description')).toBe('Twitter description')
        expect(getMetaContent('name', 'twitter:image')).toBe('/twitter.png')
        expect(getMetaContent('name', 'theme-color')).toBe('#0f172a')
        expect(getMetaContent('name', 'keywords')).toBe('one, two')

        updateDocumentMeta({ title: 'Next' })

        expect(getMetaContent('name', 'keywords')).toBeNull()
        expect(getMetaContent('name', 'theme-color')).toBeNull()
        expect(getMetaContent('property', 'og:image:alt')).toBeNull()
        expect(getMetaContent('property', 'og:url')).toBeNull()
        expect(getMetaContent('property', 'og:type')).toBe('website')
        expect(getMetaContent('name', 'twitter:card')).toBeNull()
        expect(getMetaContent('name', 'twitter:site')).toBeNull()
        expect(getMetaContent('name', 'twitter:creator')).toBeNull()
        expect(getMetaContent('name', 'twitter:title')).toBeNull()
        expect(getMetaContent('name', 'twitter:description')).toBeNull()
        expect(getMetaContent('name', 'twitter:image')).toBeNull()
    })

    it('resolves fallback social metadata from title, description and image', () => {
        updateDocumentMeta({
            title: 'Fallback',
            description: 'Fallback description',
            ogImage: '/og.png',
            twitterSite: '@hedhop',
        })

        expect(getMetaContent('property', 'og:title')).toBe('Fallback')
        expect(getMetaContent('property', 'og:description')).toBe('Fallback description')
        expect(getMetaContent('property', 'og:image')).toBe('/og.png')
        expect(getMetaContent('name', 'twitter:card')).toBe('summary_large_image')
        expect(getMetaContent('name', 'twitter:title')).toBe('Fallback')
        expect(getMetaContent('name', 'twitter:description')).toBe('Fallback description')
        expect(getMetaContent('name', 'twitter:image')).toBe('/og.png')
    })

    it('updates preexisting description and canonical tags in place without duplicating', () => {
        const description = document.createElement('meta')
        description.setAttribute('name', 'description')
        description.setAttribute('content', 'Old description')
        document.head.appendChild(description)
        const canonical = document.createElement('link')
        canonical.setAttribute('rel', 'canonical')
        canonical.setAttribute('href', '/old')
        document.head.appendChild(canonical)

        updateDocumentMeta({ title: 'Updated', description: 'New description', canonical: '/new' })

        const descriptions = document.head.querySelectorAll('meta[name="description"]')
        expect(descriptions).toHaveLength(1)
        expect(descriptions[0]).toBe(description)
        expect(description.getAttribute('content')).toBe('New description')

        const canonicals = document.head.querySelectorAll('link[rel="canonical"]')
        expect(canonicals).toHaveLength(1)
        expect(canonicals[0]).toBe(canonical)
        expect(canonical.getAttribute('href')).toBe('/new')
    })

    it('removes duplicate existing meta and link tags', () => {
        const firstDescription = document.createElement('meta')
        firstDescription.setAttribute('name', 'description')
        firstDescription.setAttribute('content', 'First')
        document.head.appendChild(firstDescription)
        const secondDescription = document.createElement('meta')
        secondDescription.setAttribute('name', 'description')
        secondDescription.setAttribute('content', 'Second')
        document.head.appendChild(secondDescription)
        const firstCanonical = document.createElement('link')
        firstCanonical.setAttribute('rel', 'canonical')
        firstCanonical.setAttribute('href', '/a')
        document.head.appendChild(firstCanonical)
        const secondCanonical = document.createElement('link')
        secondCanonical.setAttribute('rel', 'canonical')
        secondCanonical.setAttribute('href', '/b')
        document.head.appendChild(secondCanonical)

        updateDocumentMeta({ title: 'Deduped', description: 'Final', canonical: '/final' })

        const descriptions = document.head.querySelectorAll('meta[name="description"]')
        expect(descriptions).toHaveLength(1)
        expect(descriptions[0]).toBe(firstDescription)
        expect(firstDescription.getAttribute('content')).toBe('Final')
        expect(secondDescription.isConnected).toBe(false)

        const canonicals = document.head.querySelectorAll('link[rel="canonical"]')
        expect(canonicals).toHaveLength(1)
        expect(canonicals[0]).toBe(firstCanonical)
        expect(firstCanonical.getAttribute('href')).toBe('/final')
        expect(secondCanonical.isConnected).toBe(false)
    })

    it('removes duplicate og/twitter tags and updates the first in place', () => {
        const firstOg = document.createElement('meta')
        firstOg.setAttribute('property', 'og:image')
        firstOg.setAttribute('content', '/old.png')
        document.head.appendChild(firstOg)
        const secondOg = document.createElement('meta')
        secondOg.setAttribute('property', 'og:image')
        secondOg.setAttribute('content', '/dup.png')
        document.head.appendChild(secondOg)

        updateDocumentMeta({ title: 'Social', ogImage: '/new.png' })

        const ogImages = document.head.querySelectorAll('meta[property="og:image"]')
        expect(ogImages).toHaveLength(1)
        expect(ogImages[0]).toBe(firstOg)
        expect(firstOg.getAttribute('content')).toBe('/new.png')
        expect(secondOg.isConnected).toBe(false)
    })

    it('removes tags when content is an empty string', () => {
        const firstDescription = document.createElement('meta')
        firstDescription.setAttribute('name', 'description')
        firstDescription.setAttribute('content', 'Old')
        document.head.appendChild(firstDescription)
        const secondDescription = document.createElement('meta')
        secondDescription.setAttribute('name', 'description')
        secondDescription.setAttribute('content', 'Duplicate')
        document.head.appendChild(secondDescription)
        const canonical = document.createElement('link')
        canonical.setAttribute('rel', 'canonical')
        canonical.setAttribute('href', '/old')
        document.head.appendChild(canonical)

        updateDocumentMeta({ title: 'Empty', description: '', canonical: '' })

        expect(firstDescription.isConnected).toBe(false)
        expect(secondDescription.isConnected).toBe(false)
        expect(canonical.isConnected).toBe(false)
        expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(0)
        expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(0)
    })

    it('falls back to the summary twitter card when no image is available', () => {
        updateDocumentMeta({ title: 'No image', description: 'Plain', twitterSite: '@hedhop' })

        expect(getMetaContent('name', 'twitter:card')).toBe('summary')
        expect(getMetaContent('name', 'twitter:site')).toBe('@hedhop')
        expect(getMetaContent('name', 'twitter:title')).toBe('No image')
        expect(getMetaContent('name', 'twitter:description')).toBe('Plain')
        expect(getMetaContent('name', 'twitter:image')).toBeNull()
    })
})
