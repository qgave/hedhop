import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadHedhopConfig } from '../../../src/config/load'

const dirs: string[] = []

afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('loadHedhopConfig function exports', () => {
    it('evaluates a config function with Vite command and mode env', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'hedhop-config-function-'))
        dirs.push(dir)
        await writeFile(
            join(dir, 'hedhop.config.mjs'),
            [
                'export default ({ command, mode }) => ({',
                '    debug: command === \'serve\' && mode === \'development\',',
                '    server: { port: 8234 },',
                '})',
                '',
            ].join('\n')
        )

        const config = await loadHedhopConfig(dir, 'serve', 'development')
        expect(config.debug).toBe(true)
        expect(config.server.port).toBe(8234)
    })

    const formats = [
        {
            file: 'hedhop.config.cjs',
            port: 8235,
            typeModule: false,
            source: [
                'module.exports = ({ command, mode }) => ({',
                '    debug: command === \'serve\' && mode === \'development\',',
                '    server: { port: 8235 },',
                '})',
                '',
            ].join('\n'),
        },
        {
            file: 'hedhop.config.cts',
            port: 8236,
            typeModule: false,
            source: [
                'const config = ({ command, mode }: { command: string; mode: string }) => ({',
                '    debug: command === \'serve\' && mode === \'development\',',
                '    server: { port: 8236 },',
                '})',
                'module.exports = config',
                '',
            ].join('\n'),
        },
        {
            file: 'hedhop.config.ts',
            port: 8237,
            typeModule: true,
            source: [
                'export default ({ command, mode }: { command: string; mode: string }) => ({',
                '    debug: command === \'serve\' && mode === \'development\',',
                '    server: { port: 8237 },',
                '})',
                '',
            ].join('\n'),
        },
        {
            file: 'hedhop.config.mts',
            port: 8238,
            typeModule: false,
            source: [
                'export default ({ command, mode }: { command: string; mode: string }) => ({',
                '    debug: command === \'serve\' && mode === \'development\',',
                '    server: { port: 8238 },',
                '})',
                '',
            ].join('\n'),
        },
        {
            file: 'hedhop.config.js',
            port: 8239,
            typeModule: true,
            source: [
                'export default ({ command, mode }) => ({',
                '    debug: command === \'serve\' && mode === \'development\',',
                '    server: { port: 8239 },',
                '})',
                '',
            ].join('\n'),
        },
    ]

    it.each(formats)(
        'loads a real $file function config',
        async ({ file, port, source, typeModule }) => {
            const dir = await mkdtemp(join(tmpdir(), 'hedhop-config-function-'))
            dirs.push(dir)
            if (typeModule) {
                await writeFile(join(dir, 'package.json'), '{"type":"module"}')
            }
            await writeFile(join(dir, file), source)

            const config = await loadHedhopConfig(dir, 'serve', 'development')
            expect(config.debug).toBe(true)
            expect(config.server.port).toBe(port)
        }
    )

    it('prefers the documented config file precedence when several files exist', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'hedhop-config-function-'))
        dirs.push(dir)
        await writeFile(join(dir, 'package.json'), '{"type":"module"}')
        const writeConfig = (file: string, port: number): Promise<void> =>
            writeFile(
                join(dir, file),
                [
                    'export default () => ({',
                    `    server: { port: ${port} },`,
                    '})',
                    '',
                ].join('\n')
            )
        await writeConfig('hedhop.config.ts', 8241)
        await writeConfig('hedhop.config.mts', 8242)
        await writeConfig('hedhop.config.js', 8243)
        await writeConfig('hedhop.config.mjs', 8244)

        expect((await loadHedhopConfig(dir, 'serve', 'development')).server.port).toBe(8241)
        await rm(join(dir, 'hedhop.config.ts'))
        expect((await loadHedhopConfig(dir, 'serve', 'development')).server.port).toBe(8242)
        await rm(join(dir, 'hedhop.config.mts'))
        expect((await loadHedhopConfig(dir, 'serve', 'development')).server.port).toBe(8243)
        await rm(join(dir, 'hedhop.config.js'))
        expect((await loadHedhopConfig(dir, 'serve', 'development')).server.port).toBe(8244)
    })
})
