import type { ConfigExport, PageConfig, PageParams } from '../types/page';

export const resolveConfig = async (configExport: ConfigExport | undefined, params: PageParams, url?: string, request?: Request): Promise<PageConfig> => {
    if (!configExport) return {};
    if (typeof configExport === 'function') {
        return configExport({ params, url, request });
    }
    return configExport;
};
