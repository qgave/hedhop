import type { Plugin } from 'vite';
import {
    SPLIT_MIN_CHUNK_SIZE,
    SPLIT_MAX_CHUNK_SIZE,
    SPLIT_MIN_SHARED_IMPORTERS,
} from './constants.js';

export interface ChunkStrategy {
    routes: Map<string, string[]>;
    components: Map<string, string[]>;
    vendors: Map<string, string[]>;
    shared: Map<string, string[]>;
}

export interface ModuleInfo {
    id: string;
    size: number;
    imports: string[];
    importedBy: string[];
    isVendor: boolean;
    isShared: boolean;
}

export interface SplitConfig {
    minChunkSize?: number;
    maxChunkSize?: number;
    minSharedImporters?: number;
    debug?: boolean;
}

export interface ViteModuleNode {
    id?: string;
    code?: string;
    importedModules?: Set<ViteModuleNode>;
    importers?: Set<ViteModuleNode>;
}

export class DependencyAnalyzer {
    private modules = new Map<string, ModuleInfo>();
    private config: Required<SplitConfig>;

    constructor(config: SplitConfig = {}) {
        this.config = {
            minChunkSize: config.minChunkSize ?? SPLIT_MIN_CHUNK_SIZE,
            maxChunkSize: config.maxChunkSize ?? SPLIT_MAX_CHUNK_SIZE,
            minSharedImporters: config.minSharedImporters ?? SPLIT_MIN_SHARED_IMPORTERS,
            debug: config.debug ?? false,
        };
    }

    analyze(moduleGraph: Map<string, ViteModuleNode>): ChunkStrategy {
        for (const [id, module] of moduleGraph) this.addModule(id, module);
        this.detectSharedDependencies();
        return this.createChunkStrategy();
    }

    private addModule(id: string, module: ViteModuleNode): void {
        this.modules.set(id, {
            id,
            size: module.code?.length || 0,
            imports: this.getImports(module),
            importedBy: this.getImportedBy(module),
            isVendor: id.includes('node_modules'),
            isShared: false,
        });
    }

    private getImports(module: ViteModuleNode): string[] {
        return Array.from(module.importedModules || []).map((m) => m.id).filter((id): id is string => Boolean(id));
    }

    private getImportedBy(module: ViteModuleNode): string[] {
        return Array.from(module.importers || []).map((m) => m.id).filter((id): id is string => Boolean(id));
    }

    private detectSharedDependencies(): void {
        for (const info of this.modules.values()) {
            if (!info.isVendor && info.importedBy.length >= this.config.minSharedImporters) {
                info.isShared = true;
            }
        }
    }

    private createChunkStrategy(): ChunkStrategy {
        const strategy: ChunkStrategy = { routes: new Map(), components: new Map(), vendors: new Map(), shared: new Map() };

        for (const [id, info] of this.modules) {
            if (info.isVendor) this.addToChunk(strategy.vendors, this.extractPackageName(id), id);
            else if (info.isShared) this.addToChunk(strategy.shared, this.extractDirectory(id), id);
            else if (id.includes('/pages/') || id.includes('/routes/')) this.addToChunk(strategy.routes, this.extractRouteName(id), id);
            else this.addToChunk(strategy.components, this.extractDirectory(id), id);
        }

        return strategy;
    }

    private addToChunk(map: Map<string, string[]>, key: string, id: string): void {
        const arr = map.get(key) ?? [];
        if (!map.has(key)) map.set(key, arr);
        arr.push(id);
    }

    private extractPackageName(id: string): string {
        return id.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)/)?.[1] || 'vendor';
    }

    private extractDirectory(id: string): string {
        return id.split('/').slice(0, -1).join('/');
    }

    private extractRouteName(id: string): string {
        return id.match(/\/pages\/(.+?)\.(tsx?|jsx?)$/)?.[1] || 'unknown';
    }

    getStats() {
        let totalSize = 0, vendorSize = 0, sharedCount = 0;
        for (const info of this.modules.values()) {
            totalSize += info.size;
            if (info.isVendor) vendorSize += info.size;
            if (info.isShared) sharedCount++;
        }
        return { totalModules: this.modules.size, totalSize, vendorSize, sharedModules: sharedCount, avgModuleSize: totalSize / this.modules.size };
    }
}

export class ChunkOptimizer {
    private config: Required<SplitConfig>;

    constructor(config: SplitConfig = {}) {
        this.config = {
            minChunkSize: config.minChunkSize ?? SPLIT_MIN_CHUNK_SIZE,
            maxChunkSize: config.maxChunkSize ?? SPLIT_MAX_CHUNK_SIZE,
            minSharedImporters: config.minSharedImporters ?? SPLIT_MIN_SHARED_IMPORTERS,
            debug: config.debug ?? false,
        };
    }

    optimize(_: ChunkStrategy): { manualChunks: (id: string) => string | undefined; chunkSizeWarningLimit: number } {
        return {
            manualChunks: (id: string) => {
                if (id.includes('node_modules')) {
                    if (id.includes('react') || id.includes('scheduler')) return 'vendor-react';
                    return `vendor-${id.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)/)?.[1]?.replace(/[@/]/g, '-') || 'other'}`;
                }
                if (id.includes('/pages/')) {
                    return `route-${id.match(/\/pages\/(.+?)\.(tsx?|jsx?)$/)?.[1]?.replace(/\//g, '-') || 'unknown'}`;
                }
                return undefined;
            },
            chunkSizeWarningLimit: this.config.maxChunkSize,
        };
    }
}

export function autoCodeSplit(config: SplitConfig = {}): Plugin {
    const analyzer = new DependencyAnalyzer(config);
    const optimizer = new ChunkOptimizer(config);
    let strategy: ChunkStrategy = {
        routes: new Map(),
        components: new Map(),
        vendors: new Map(),
        shared: new Map(),
    };

    return {
        name: 'hedhop-auto-code-split',
        buildEnd() {
            const ctx = this as unknown as { moduleGraph?: Map<string, ViteModuleNode> };
            if (ctx.moduleGraph) {
                strategy = analyzer.analyze(ctx.moduleGraph);
                if (config.debug) console.log('[Hedhop Split] Strategy:', analyzer.getStats());
            }
        },
        config() {
            return {
                build: {
                    rollupOptions: {
                        output: optimizer.optimize(strategy),
                    },
                },
            };
        },
    };
}
