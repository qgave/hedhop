// Routing: match engine + page config resolution.
export {
    HedhopRouter,
    createRouter,
    initRouter,
    matchRoute,
    setModuleLoader,
    getRouterConfig,
} from './engine.js'
export { resolveConfig } from './page-config.js'
