import { beforeAll, describe, expect, it, vi } from 'vitest'
import { init } from 'es-module-lexer/minimal'
import { boundaryValidator, getViolations } from '../../../src/integrations/vite/boundary-validator'

type TransformContext = {
    error: (msg: string) => never
    warn: (msg: string) => void
}

type TransformFn = (this: TransformContext, code: string, id: string) => unknown

const runTransform = async (
    plugin: ReturnType<typeof boundaryValidator>,
    code: string,
    id: string,
    context: TransformContext
): Promise<unknown> => {
    const transform = plugin.transform as unknown as TransformFn
    return await transform.call(context, code, id)
}

beforeAll(async () => {
    await init()
})

describe('boundary validator', () => {
    it('detects scoped server packages', () => {
        const custom = new Set(['@scope/db'])
        expect(getViolations(`'use client'\nimport db from '@scope/db'`, custom)).toEqual(['@scope/db'])
        expect(getViolations(`'use client'\nimport db from '@scope/db/client'`, custom)).toEqual(['@scope/db/client'])
    })

    it('still detects node builtins', () => {
        expect(getViolations(`'use client'\nimport fs from 'node:fs'`, new Set())).toEqual(['node:fs'])
    })

    it('detects node builtin subpaths with and without the node: prefix', () => {
        expect(getViolations(`'use client'\nimport fs from 'node:fs/promises'`, new Set()))
            .toEqual(['node:fs/promises'])
        expect(getViolations(`'use client'\nimport fs from 'fs/promises'`, new Set()))
            .toEqual(['fs/promises'])
    })

    it('throws in strict mode instead of swallowing the error', async () => {
        const error = vi.fn((msg: string) => {
            throw new Error(`vite-error:${msg}`)
        })
        const warn = vi.fn()
        const plugin = boundaryValidator({ strict: true })

        await expect(
            runTransform(
                plugin,
                `'use client'\nimport fs from 'node:fs'`,
                '/tmp/client.tsx',
                { error, warn }
            )
        ).rejects.toThrow(/vite-error:.*Server-only module/)

        expect(error).toHaveBeenCalledWith(expect.stringContaining('node:fs'))
        expect(warn).not.toHaveBeenCalled()
    })

    it('warns in non-strict mode', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator({ strict: false })

        const result = await runTransform(
            plugin,
            `'use client'\nimport fs from 'node:fs'`,
            '/tmp/client.tsx',
            { error, warn }
        )

        expect(result).toBeNull()
        expect(error).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('node:fs'))
    })

    it('reports parser failures instead of swallowing them', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator({ strict: false })

        await runTransform(plugin, `'use client'\nimport {`, '/tmp/broken.tsx', { error, warn })

        expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not parse'))
        expect(error).not.toHaveBeenCalled()
    })

    it('throws on parser failures in strict mode', async () => {
        const error = vi.fn((msg: string) => {
            throw new Error(`vite-error:${msg}`)
        })
        const warn = vi.fn()
        const plugin = boundaryValidator({ strict: true })

        await expect(
            runTransform(plugin, `'use client'\nimport {`, '/tmp/broken.tsx', { error, warn })
        ).rejects.toThrow(/vite-error:.*could not parse/)

        expect(error).toHaveBeenCalledWith(expect.stringContaining('could not parse'))
        expect(warn).not.toHaveBeenCalled()
    })

    it('does nothing when disabled', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator({ enabled: false })

        const result = await runTransform(
            plugin,
            `'use client'\nimport fs from 'node:fs'`,
            '/tmp/client.tsx',
            { error, warn }
        )

        expect(result).toBeNull()
        expect(error).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
    })

    it('skips node_modules and non-JS files by default', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator()

        await runTransform(
            plugin,
            `'use client'\nimport fs from 'node:fs'`,
            '/tmp/node_modules/pkg/client.tsx',
            { error, warn }
        )
        await runTransform(
            plugin,
            `'use client'\nimport fs from 'node:fs'`,
            '/tmp/styles.css',
            { error, warn }
        )

        expect(error).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
    })

    it('honors custom include and exclude filters', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator({
            include: ['**/*.custom'],
            exclude: ['**/skip/**'],
        })

        await runTransform(
            plugin,
            `'use client'\nimport fs from 'node:fs'`,
            '/tmp/other.tsx',
            { error, warn }
        )
        await runTransform(
            plugin,
            `'use client'\nimport fs from 'node:fs'`,
            '/tmp/skip/client.custom',
            { error, warn }
        )
        expect(warn).not.toHaveBeenCalled()

        await runTransform(
            plugin,
            `'use client'\nimport fs from 'node:fs'`,
            '/tmp/client.custom',
            { error, warn }
        )
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('node:fs'))
    })

    it('ignores files without a real use client directive', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator()

        await runTransform(plugin, `import fs from 'node:fs'`, '/tmp/plain.tsx', { error, warn })
        await runTransform(
            plugin,
            `// 'use client'\nimport fs from 'node:fs'`,
            '/tmp/line-comment.tsx',
            { error, warn }
        )
        await runTransform(
            plugin,
            `/* 'use client' */\nimport fs from 'node:fs'`,
            '/tmp/block-comment.tsx',
            { error, warn }
        )
        await runTransform(
            plugin,
            `import fs from 'node:fs'\nexport const x = 'use client'`,
            '/tmp/string.tsx',
            { error, warn }
        )

        expect(error).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
    })

    it('detects built-in server package subpaths and subpaths of configured package prefixes', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator({
            strict: false,
            additionalServerModules: ['@acme/db'],
        })

        await runTransform(
            plugin,
            `'use client'\nimport db from '@acme/db/edge'\nimport pool from 'pg/pool'`,
            '/tmp/client.tsx',
            { error, warn }
        )

        expect(warn).toHaveBeenCalledWith(expect.stringContaining('@acme/db/edge'))
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('pg/pool'))
    })

    it('does not match configured module prefixes that only share a leading string', () => {
        const packagePrefix = new Set(['@acme/db'])
        expect(getViolations(`'use client'\nimport db from '@acme/dbx'`, packagePrefix)).toEqual([])
        expect(getViolations(`'use client'\nimport db from '@acme/db-extra/client'`, packagePrefix)).toEqual([])

        const subpathPrefix = new Set(['@acme/db/edge'])
        expect(getViolations(`'use client'\nimport db from '@acme/db/edges'`, subpathPrefix)).toEqual([])
    })

    it('detects additionalServerModules entries configured as an exact subpath or nested below it', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator({
            strict: false,
            additionalServerModules: ['@acme/db/edge', 'pg/pool'],
        })

        expect(getViolations(`'use client'\nimport deep from '@acme/db/edge/nested'`, new Set(['@acme/db/edge'])))
            .toEqual(['@acme/db/edge/nested'])

        await runTransform(
            plugin,
            `'use client'\nimport db from '@acme/db/edge'\nimport pool from 'pg/pool'`,
            '/tmp/client.tsx',
            { error, warn }
        )

        expect(warn).toHaveBeenCalledWith(expect.stringContaining('@acme/db/edge'))
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('pg/pool'))
    })

    it('detects server imports inside TSX/TypeScript syntax after Oxc stripping', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator({ strict: false })
        const code = `'use client'
import Link from 'next/link'
import pg from 'pg'
type Props = { label: string }
export function View({ label }: Props) {
    return <div data-label={label}>hello</div>
}
`

        await runTransform(plugin, code, '/tmp/View.tsx', { error, warn })

        expect(warn).toHaveBeenCalledTimes(1)
        const message = warn.mock.calls[0]?.[0] as string
        expect(message).toContain('Server-only module(s)')
        expect(message).toContain('File: /tmp/View.tsx')
        expect(message).toMatch(/Modules: pg$/)
    })

    it('handles TSX with a non-existent file id without crashing', async () => {
        const error = vi.fn()
        const warn = vi.fn()
        const plugin = boundaryValidator({ strict: false })
        const code = `'use client'
import pg from 'pg'
type Props = { label: string }
export const View = ({ label }: Props) => <div>{label}</div>
`

        const result = await runTransform(
            plugin,
            code,
            '/tmp/does-not-exist/components/Missing.tsx',
            { error, warn }
        )

        expect(result).toBeNull()
        expect(error).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledTimes(1)
        const message = warn.mock.calls[0]?.[0] as string
        expect(message).toContain('Server-only module(s)')
        expect(message).toContain('File: /tmp/does-not-exist/components/Missing.tsx')
        expect(message).toMatch(/Modules: pg$/)
    })
})
