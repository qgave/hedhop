import { AsyncLocalStorage } from 'node:async_hooks'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { requestContext, setContextStorage } from '../../../src/request/context'
import { Link } from '../../../src/ui/Link'

const renderAt = (url: string, href: string) =>
    requestContext.run(
        { request: new Request(url), config: {} },
        () => renderToStaticMarkup(<Link href={href}>link</Link>)
    )

describe('Link SSR', () => {
    beforeAll(() => {
        setContextStorage(new AsyncLocalStorage())
    })

    afterAll(() => {
        setContextStorage({ getStore: () => undefined, run: (_, callback) => callback() })
    })

    it('marks the link matching the request pathname as current', () => {
        expect(renderAt('https://app.test/about', '/about')).toContain('aria-current="page"')
        expect(renderAt('https://app.test/about', '/other')).not.toContain('aria-current')
    })

    it('keeps nested links inactive from a parent SSR pathname', () => {
        expect(renderAt('https://app.test/about', '/about/team')).not.toContain('aria-current')
        expect(renderAt('https://app.test/about/team', '/about')).toContain('aria-current="page"')
    })
})
