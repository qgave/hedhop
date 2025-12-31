import type { ConfigExport, PageConfig, PageParams } from '../../api/types/page';

export async function resolveConfig(configExport: ConfigExport | undefined, params: PageParams, url?: string): Promise<PageConfig> {
    if (!configExport) return {};
    if (typeof configExport === 'function') {
        const result = configExport({ params, url });
        return result instanceof Promise ? await result : result;
    }
    return configExport;
}
