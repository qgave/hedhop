export { hedhop, type HedhopPluginOptions } from './plugin.js';

export {
    autoCodeSplit,
    DependencyAnalyzer,
    ChunkOptimizer,
    type ChunkStrategy,
    type ModuleInfo,
    type SplitConfig,
    type ViteModuleNode,
} from './auto-split.js';

export {
    boundaryValidator,
    type BoundaryValidatorOptions,
} from './boundary-validator.js';

export {
    loadHedhopConfig,
    type Hedhop,
} from './config-loader.js';


export {
    PrefetchManager,
    RoutePredictor,
    getPrefetchManager,
    getRoutePredictor,
    prefetch,
    predictAndPrefetch,
    resetPrefetchManager,
    resetRoutePredictor,
    type PrefetchOptions,
    type PrefetchTask,
} from './prefetch.js';

export {
    SelectiveModuleGraph,
    type GraphNode,
    type GraphStats,
    type SelectiveGraphOptions,
} from './selective-graph.js';

export * from './constants.js';
