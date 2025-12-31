import type { RouteManifest } from './analyzer';
import type { PageMetadata } from '../../api/types/index';

export interface Manifest { version: string; buildTime: string; routes: RouteEntry[]; metadata: Record<string, PageMetadata>; stats: ManifestStats; }
export interface RouteEntry { path: string; isStatic: boolean; params: string[]; modulePath?: string; chunkName?: string; }
export interface ManifestStats { totalRoutes: number; staticRoutes: number; dynamicRoutes: number; totalMetadata: number; }

export class ManifestGenerator {
    generate(routeManifest: RouteManifest): Manifest {
        const routes = routeManifest.routes.map(r => ({
            path: r.path,
            isStatic: r.isStatic,
            params: r.params,
            modulePath: r.modulePath,
            chunkName: this.getChunkName(r.path)
        }));
        const metadata: Record<string, PageMetadata> = {};
        for (const [path, meta] of routeManifest.metadata) metadata[path] = meta;
        return {
            version: '1.0.0',
            buildTime: new Date().toISOString(),
            routes,
            metadata,
            stats: {
                totalRoutes: routeManifest.totalRoutes,
                staticRoutes: routeManifest.staticRoutes.length,
                dynamicRoutes: routeManifest.dynamicRoutes.length,
                totalMetadata: routeManifest.metadata.size
            }
        };
    }
    private getChunkName(path: string): string { return 'route-' + (path.replace(/^\//, '').replace(/\//g, '-').replace(/:/g, '_').replace(/[^a-zA-Z0-9_-]/g, '') || 'index'); }
    toJSON(manifest: Manifest): string { return JSON.stringify(manifest, null, 2); }
    toTypeScript(manifest: Manifest): string {
        return `export interface RouteManifest {
  version: string;
  buildTime: string;
  routes: RouteEntry[];
  metadata: Record<string, PageMetadata>;
  stats: ManifestStats;
}

export const manifest: RouteManifest = ${JSON.stringify(manifest, null, 2)};`;
    }
}

export function generateManifest(routeManifest: RouteManifest): Manifest {
    return new ManifestGenerator().generate(routeManifest);
}
