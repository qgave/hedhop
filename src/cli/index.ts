#!/usr/bin/env node
process.env.NODE_ENV = 'production';

import cac from 'cac';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const cli = cac('hedhop');
const cwd = process.cwd();

const spawnVite = (...args: string[]) => {
    const proc = spawn('npx', ['vite', ...args], { cwd, stdio: 'inherit', shell: true });
    proc.on('close', (code) => process.exit(code ?? 0));
};

cli.command('dev', 'Start development server')
    .action(() => {
        process.env.NODE_ENV = 'development';
        spawnVite();
    });

cli.command('build', 'Build for production')
    .action(() => spawnVite('build'));

cli.command('start', 'Start production server')
    .option('-p, --port <port>', 'Port to listen on', { default: 7105 })
    .option('-h, --hostname <hostname>', 'Hostname to listen on', { default: '0.0.0.0' })
    .option('-d, --debug', 'Enable debug mode', { default: false })
    .action(async (options) => {
        const { port, hostname, debug } = options;
        const adapter = path.resolve(__dirname, '../integrations/adapters/node.js');
        const { createNodeServer } = await import(pathToFileURL(adapter).href);
        const { listen } = createNodeServer({
            port: parseInt(port),
            hostname,
            debug,
            serverDir: 'dist/rsc',
            staticDir: 'dist/client'
        });
        try {
            await listen();
        } catch (error: any) {
            if (error.code === 'EADDRINUSE') {
                console.error(`\n❌ Port ${port} is already in use.`);
                console.error(`   Try using a different port: --port ${port + 1}\n`);
                process.exit(1);
            }
            throw error;
        }
    });

cli.help();
cli.version('0.0.1');
cli.parse();
