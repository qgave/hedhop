import type { RouteManifest } from './analyzer'
import type { PageMetadata } from '../../api/types/index'

export interface CodeGenOptions {
  debug?: boolean
  target?: 'node' | 'browser'
  treeShaking?: boolean
}

export class CodeGenerator {
  private options: CodeGenOptions

  constructor(options: CodeGenOptions = {}) {
    this.options = { debug: false, target: 'browser', treeShaking: true, ...options }
  }

  generateRouter(manifest: RouteManifest): string {
    const { routes, staticRoutes } = manifest

    const imports = routes
      .filter(r => r.modulePath)
      .map(r => `import ${this.getVarName(r.path)} from '${r.modulePath}';`)
      .join('\n')

    const entries = routes
      .map(r => {
        const component = r.modulePath ? this.getVarName(r.path) : 'null'
        const params = JSON.stringify(r.params)
        return `'${r.path}': { component: ${component}, isStatic: ${r.isStatic}, params: ${params} }`
      })
      .join(',\n    ')

    const staticCases = staticRoutes
      .map(path => `case '${path}': return map['${path}'];`)
      .join('\n        ')

    return `${imports}

const map = {
    ${entries}
};

const regexCache = new Map();

function matchRoute(pathname) {
    switch (pathname) {
        ${staticCases}
    }
    
    for (const key in map) {
        const route = map[key];
        if (route.isStatic) continue;
        
        let regex = regexCache.get(key);
        if (!regex) {
            const pattern = '^' + key.replace(/:[^/]+/g, '([^/]+)') + '$';
            regex = new RegExp(pattern);
            regexCache.set(key, regex);
        }
        
        const match = pathname.match(regex);
        if (match) {
            const params = {};
            route.params.forEach((p, i) => params[p] = match[i + 1]);
            return { ...route, params };
        }
    }
    return null;
}

export { matchRoute, map as routeMap };`
  }

  generateMetadataManifest(manifest: RouteManifest): string {
    const metadata: Record<string, PageMetadata> = {}
    for (const [path, meta] of manifest.metadata) metadata[path] = meta
    return `export const metadataManifest = ${JSON.stringify(metadata, null, 2)};`
  }

  generateBundleConfig(manifest: RouteManifest): string {
    const vendor = new Set<string>()
    const framework = new Set<string>()
    const routes = new Set<string>()

    for (const route of manifest.routes) {
      for (const dep of route.dependencies) {
        if (dep.startsWith('react') || dep.startsWith('hedhop')) framework.add(dep)
        else if (!dep.startsWith('.')) vendor.add(dep)
        else routes.add(dep)
      }
    }

    return `export const bundleConfig = { 
    manualChunks: { 
        vendor: ${JSON.stringify([...vendor])}, 
        framework: ${JSON.stringify([...framework])} 
    }, 
    routeChunks: ${JSON.stringify([...routes])} 
};`
  }

  private getVarName(path: string): string {
    return 'Route_' + path.replace(/[^a-zA-Z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
  }
}

export const generateOptimizedRouter = (manifest: RouteManifest, options?: CodeGenOptions) =>
  new CodeGenerator(options).generateRouter(manifest)
