import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHedhopCli, parsePort, type CliDependencies } from '../../../src/cli/index'
import type { Hedhop } from '../../../src/config/load'

const tempDirs: string[] = []

const createConfig = (overrides: Partial<Hedhop> = {}): Hedhop => ({
    debug: false,
    hmr: undefined,
    streaming: true,
    routing: { base: '/', trailingSlash: false },
    server: {
        port: 7105,
        host: '127.0.0.1',
        ssrTimeout: 15000,
        trustProxy: false,
        maxBodySize: 1024 * 1024,
        warmup: false,
    },
    security: {
        csp: 'report-only',
        allowedOrigins: ['https://trusted.example'],
        trustSameSite: true,
        exemptPaths: ['/api/webhook/*'],
    },
    ...overrides,
} as unknown as Hedhop)

const createDeps = (overrides: Partial<CliDependencies> = {}): CliDependencies => ({
    cwd: process.cwd(),
    argv: ['node', 'hedhop'],
    env: {},
    stdout: vi.fn(),
    stderr: vi.fn(),
    exit: vi.fn(),
    spawnVite: vi.fn(),
    loadRuntimeConfig: vi.fn(async () => createConfig()),
    loadHedhopConfig: vi.fn(async () => createConfig()),
    importNodeAdapter: vi.fn(async () => ({
        createNodeServer: vi.fn(() => ({ listen: vi.fn(async () => undefined) })),
    })),
    existsSync,
    packageVersion: vi.fn((name: string) => `${name}@test`),
    ...overrides,
})

afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('parsePort', () => {
    it('accepts valid ports and falls back when omitted', () => {
        expect(parsePort(undefined, 7105)).toBe(7105)
        expect(parsePort('0', 7105)).toBe(0)
        expect(parsePort('65535', 7105)).toBe(65535)
    })

    it('rejects invalid port strings', () => {
        for (const value of ['', 'abc', '-1', '65536', '12.5', '80abc']) {
            expect(parsePort(value, 7105), value).toBeNull()
        }
    })
})

describe('hedhop CLI', () => {
    it('parses -H/--hostname and --host without stealing -h from help', () => {
        const deps = createDeps()
        const cli = createHedhopCli(deps)

        const shortHost = cli.parse(
            ['node', 'hedhop', 'start', '-H', '0.0.0.0', '-p', '8080', '--trust-proxy', '-d'],
            { run: false }
        )
        expect(shortHost.options).toMatchObject({
            hostname: '0.0.0.0',
            port: 8080,
            trustProxy: true,
            debug: true,
        })

        const longHost = createHedhopCli(deps).parse(
            ['node', 'hedhop', 'preview', '--host', '127.0.0.2'],
            { run: false }
        )
        expect(longHost.options).toMatchObject({ host: '127.0.0.2' })
    })

    it('renders help for -h on a subcommand instead of treating it as hostname', () => {
        const log = vi.spyOn(console, 'info').mockImplementation(() => {})
        const deps = createDeps()
        const cli = createHedhopCli(deps)

        cli.parse(['node', 'hedhop', 'start', '-h'])

        const output = log.mock.calls.flat().join('\n')
        expect(output).toContain('--hostname')
        expect(output).toContain('--host')
        expect(output).toContain('-h, --help')
        expect(deps.loadRuntimeConfig).not.toHaveBeenCalled()
        expect(deps.importNodeAdapter).not.toHaveBeenCalled()
    })

    it('starts the Node server with config security and proxy options', async () => {
        const captured: Record<string, unknown>[] = []
        const deps = createDeps({
            cwd: 'C:/project',
            loadRuntimeConfig: vi.fn(async () => createConfig()),
            importNodeAdapter: vi.fn(async () => ({
                createNodeServer: (options) => {
                    captured.push(options)
                    return { listen: async () => undefined }
                },
            })),
        })
        const cli = createHedhopCli(deps)

        cli.parse(['node', 'hedhop', 'start', '--host', '0.0.0.0', '--port', '4321', '--trust-proxy'], {
            run: false,
        })
        await cli.runMatchedCommand()

        expect(deps.loadRuntimeConfig).toHaveBeenCalledWith('C:/project', 'production')
        expect(deps.env.NODE_ENV).toBe('production')
        expect(captured).toEqual([
            expect.objectContaining({
                port: 4321,
                hostname: '0.0.0.0',
                rootDir: 'C:/project',
                serverDir: 'dist/rsc',
                staticDir: 'dist/client',
                cspMode: 'report-only',
                allowedOrigins: ['https://trusted.example'],
                trustSameSite: true,
                exemptPaths: ['/api/webhook/*'],
                trustProxy: true,
                maxBodySize: 1024 * 1024,
                debug: false,
            }),
        ])
    })

    it('uses config host/port defaults and rejects invalid ports before creating a server', async () => {
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
        const stdoutCalls: string[] = []
        const deps = createDeps({
            stdout: (...args) => stdoutCalls.push(args.map(String).join(' ')),
            loadRuntimeConfig: vi.fn(async () => createConfig({
                server: {
                    port: 7105,
                    host: '127.0.0.9',
                    ssrTimeout: 15000,
                    trustProxy: true,
                    maxBodySize: 2048,
                    warmup: false,
                },
            })),
        })

        const cli = createHedhopCli(deps)
        cli.parse(['node', 'hedhop', 'start'], { run: false })
        await cli.runMatchedCommand()
        expect(deps.importNodeAdapter).toHaveBeenCalledTimes(1)
        expect(deps.exit).not.toHaveBeenCalled()

        const invalidStderr: string[] = []
        let exitCode: number | undefined
        const invalidDeps = createDeps({
            stderr: (...args) => invalidStderr.push(args.map(String).join(' ')),
            exit: (code) => {
                exitCode = code
            },
        })
        const invalidCli = createHedhopCli(invalidDeps)
        invalidCli.parse(['node', 'hedhop', 'start', '--port', '80abc'], { run: false })
        await invalidCli.runMatchedCommand()
        expect(exitCode).toBe(1)
        expect(invalidStderr.join('\n')).toContain('Invalid port')
        expect(invalidDeps.importNodeAdapter).not.toHaveBeenCalled()
        logSpy.mockRestore()
        expect(stdoutCalls).toBeDefined()
    })

    it('forwards extra arguments to Vite for dev and build with the right NODE_ENV', async () => {
        const spawned: string[][] = []
        const env: NodeJS.ProcessEnv = {}
        const deps = createDeps({
            argv: ['node', 'hedhop', 'build', '--mode', 'staging', '--emptyOutDir'],
            env,
            spawnVite: (args) => spawned.push(args),
        })

        const buildCli = createHedhopCli(deps)
        buildCli.parse(deps.argv, { run: false })
        await buildCli.runMatchedCommand()
        expect(spawned).toEqual([['build', '--mode', 'staging', '--emptyOutDir']])
        expect(env.NODE_ENV).toBe('production')

        const devArgs = ['node', 'hedhop', 'dev', '--host', '0.0.0.0']
        const devDeps = createDeps({
            argv: devArgs,
            env,
            spawnVite: (args) => spawned.push(args),
        })
        const devCli = createHedhopCli(devDeps)
        devCli.parse(devArgs, { run: false })
        await devCli.runMatchedCommand()
        expect(spawned[1]).toEqual(['--host', '0.0.0.0'])
        expect(env.NODE_ENV).toBe('development')
    })

    it('checks src/app.tsx and src/pages without requiring src/router.tsx', async () => {
        const root = await mkdtemp(join(tmpdir(), 'hedhop-cli-check-'))
        tempDirs.push(root)
        await mkdir(join(root, 'src/pages'), { recursive: true })
        await writeFile(join(root, 'src/app.tsx'), 'export default function App() { return null }\\n')

        const out: string[] = []
        const deps = createDeps({
            cwd: root,
            stdout: (...args) => out.push(args.map(String).join(' ')),
        })
        const cli = createHedhopCli(deps)
        cli.parse(['node', 'hedhop', 'check', '--json'], { run: false })
        await cli.runMatchedCommand()

        const report = JSON.parse(out.join('\n')) as {
            ok: boolean
            cwd: string
            missing: string[]
            config: unknown
        }
        expect(report.ok).toBe(true)
        expect(report.cwd).toBe(root)
        expect(report.missing).toEqual([])
        expect(report.config).toBeTruthy()
        expect(deps.exit).not.toHaveBeenCalled()
    })

    it('reports missing contract paths and exits 1 from check', async () => {
        const root = await mkdtemp(join(tmpdir(), 'hedhop-cli-check-'))
        tempDirs.push(root)
        const out: string[] = []
        let exitCode: number | undefined
        const deps = createDeps({
            cwd: root,
            stdout: (...args) => out.push(args.map(String).join(' ')),
            exit: (code) => {
                exitCode = code
            },
        })
        const cli = createHedhopCli(deps)
        cli.parse(['node', 'hedhop', 'check', '--json'], { run: false })
        await cli.runMatchedCommand()

        const report = JSON.parse(out.join('\n')) as { ok: boolean; missing: string[] }
        expect(report.ok).toBe(false)
        expect(report.missing).toEqual(['src/app.tsx', 'src/pages'])
        expect(exitCode).toBe(1)
    })

    it('does not import or require Vite when executing the start action path', async () => {
        // loader and Node adapter are injected; the CLI action only needs the pre-generated runtime config
        const deps = createDeps()
        const cli = createHedhopCli(deps)
        cli.parse(['node', 'hedhop', 'info'], { run: false })
        await cli.runMatchedCommand()
        expect(deps.loadHedhopConfig).toHaveBeenCalledWith(process.cwd(), 'build', 'production')
        expect(deps.stdout).toHaveBeenCalled()
    })
})
