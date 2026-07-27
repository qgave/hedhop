import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface RuntimeModulesOptions {
    sourceDir: string;
    targetDir: string;
    modules: readonly string[];
}

export const writeRuntimeModules = async ({
    sourceDir,
    targetDir,
    modules,
}: RuntimeModulesOptions): Promise<void> => {
    await mkdir(targetDir, { recursive: true });
    for (const name of modules) {
        const target = join(targetDir, `${name}.js`);
        const jsFile = join(sourceDir, `${name}.js`);
        try {
            await access(jsFile);
            await copyFile(jsFile, target);
            continue;
        } catch {
            // source runs have .ts siblings; the published package ships .js
        }
        const tsFile = join(sourceDir, `${name}.ts`);
        const source = await readFile(tsFile, 'utf8');
        const { transformWithOxc } = await import('vite');
        const result = await transformWithOxc(source, `${name}.ts`, {
            lang: 'ts',
            target: 'node22',
        });
        await writeFile(target, result.code);
    }
};
