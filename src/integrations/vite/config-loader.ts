import { loadConfigFromFile } from 'vite';
import { defaults, parseConfig, type HedhopConfig as Hedhop, type Env } from '../../engine/config';
export type { Hedhop };

type DeepPartial<T> = T extends object
    ? { [P in keyof T]?: DeepPartial<T[P]> }
    : T;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerge<T extends Record<string, unknown>>(target: T, source: DeepPartial<T>): T {
    const result = { ...target } as T;

    for (const key in source) {
        const sourceValue = source[key];
        if (sourceValue !== undefined) {
            if (isPlainObject(sourceValue) && isPlainObject(target[key])) {
                (result as any)[key] = deepMerge(
                    target[key] as Record<string, unknown>,
                    sourceValue as DeepPartial<Record<string, unknown>>
                );
            } else {
                (result as any)[key] = sourceValue;
            }
        }
    }

    return result;
}

export async function loadHedhopConfig(
    root: string,
    command: 'build' | 'serve',
    mode: string
): Promise<Hedhop> {
    const env: Env = { command, mode };
    const base = defaults(env);

    try {
        const result = await loadConfigFromFile(
            { command, mode },
            'hedhop.config',
            root
        );

        if (!result || !result.config) {
            return base;
        }

        let userConfig: Hedhop;

        if (typeof result.config === 'function') {
            userConfig = await (result.config as (env: Env) => Hedhop | Promise<Hedhop>)(env);
        } else {
            userConfig = result.config as Hedhop;
        }

        const validated = parseConfig(deepMerge(base, userConfig));
        return validated;
    } catch (error) {
        if (error instanceof Error && error.message.includes('Invalid hedhop.config.ts')) {
            throw error;
        }
        console.warn('[Hedhop Config] Failed to load hedhop.config.ts, using defaults:', error);
        return base;
    }
}
