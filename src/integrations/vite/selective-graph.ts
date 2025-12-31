import type { ModuleNode } from 'vite';
import {
    GRAPH_MAX_SIZE,
    GRAPH_EVICTION_RATIO,
    GRAPH_MAX_TRANSITIVE_DEPTH,
} from './constants.js';

export interface GraphNode {
    id: string;
    deps: Set<string>;
    dependents: Set<string>;
    lastAccess: number;
    hotAccepted: boolean;
}

export interface GraphStats {
    nodes: number;
    edges: number;
    avgDependencies: number;
    avgDependents: number;
}

export interface SelectiveGraphOptions {
    maxSize?: number;
    evictionRatio?: number;
}

export class SelectiveModuleGraph {
    private nodes: Map<string, GraphNode>;
    private accessOrder: Map<string, number>;
    private maxSize: number;
    private evictionRatio: number;
    private accessCounter = 0;

    constructor(options: SelectiveGraphOptions = {}) {
        this.nodes = new Map();
        this.accessOrder = new Map();
        this.maxSize = options.maxSize ?? GRAPH_MAX_SIZE;
        this.evictionRatio = options.evictionRatio ?? GRAPH_EVICTION_RATIO;
    }

    addNode(id: string, module: ModuleNode): GraphNode {
        let node = this.nodes.get(id);

        if (!node) {
            node = {
                id,
                deps: new Set(),
                dependents: new Set(),
                lastAccess: Date.now(),
                hotAccepted: module.isSelfAccepting || false,
            };
            this.nodes.set(id, node);
        }

        node.deps.clear();
        if (module.importedModules) {
            for (const dep of module.importedModules) {
                if (dep.id) {
                    node.deps.add(dep.id);
                    const depNode = this.nodes.get(dep.id);
                    if (depNode) depNode.dependents.add(id);
                }
            }
        }

        this.trackAccess(id);
        if (this.nodes.size > this.maxSize) this.evictOldest();

        return node;
    }

    getNode(id: string): GraphNode | undefined {
        const node = this.nodes.get(id);
        if (node) this.trackAccess(id);
        return node;
    }

    getDependents(id: string): Set<string> {
        const node = this.nodes.get(id);
        return node ? new Set(node.dependents) : new Set();
    }

    getDependencies(id: string): Set<string> {
        const node = this.nodes.get(id);
        return node ? new Set(node.deps) : new Set();
    }

    getTransitiveDependents(id: string, maxDepth = GRAPH_MAX_TRANSITIVE_DEPTH): Set<string> {
        const result = new Set<string>();
        const queue: Array<{ id: string; depth: number }> = [{ id, depth: 0 }];
        const visited = new Set<string>();

        while (queue.length > 0) {
            const item = queue.shift();
            if (!item || visited.has(item.id) || item.depth >= maxDepth) continue;
            visited.add(item.id);

            const node = this.nodes.get(item.id);
            if (!node) continue;

            for (const dependent of node.dependents) {
                result.add(dependent);
                queue.push({ id: dependent, depth: item.depth + 1 });
            }
        }

        return result;
    }

    removeNode(id: string): void {
        const node = this.nodes.get(id);
        if (!node) return;

        for (const depId of node.deps) {
            const depNode = this.nodes.get(depId);
            if (depNode) depNode.dependents.delete(id);
        }

        for (const dependentId of node.dependents) {
            const dependentNode = this.nodes.get(dependentId);
            if (dependentNode) dependentNode.deps.delete(id);
        }

        this.nodes.delete(id);
        this.accessOrder.delete(id);
    }

    private trackAccess(id: string): void {
        this.accessOrder.set(id, ++this.accessCounter);
        const node = this.nodes.get(id);
        if (node) node.lastAccess = Date.now();
    }

    private evictOldest(): void {
        const toEvict = Math.floor(this.maxSize * this.evictionRatio);

        const sorted = [...this.accessOrder.entries()]
            .sort((a, b) => a[1] - b[1])
            .slice(0, toEvict);

        for (const [nodeId] of sorted) {
            this.removeNode(nodeId);
        }
    }

    getStats(): GraphStats {
        let totalDeps = 0, totalDependents = 0;
        for (const node of this.nodes.values()) {
            totalDeps += node.deps.size;
            totalDependents += node.dependents.size;
        }
        const nodeCount = this.nodes.size;
        return {
            nodes: nodeCount,
            edges: totalDeps,
            avgDependencies: nodeCount > 0 ? totalDeps / nodeCount : 0,
            avgDependents: nodeCount > 0 ? totalDependents / nodeCount : 0,
        };
    }

    clear(): void {
        this.nodes.clear();
        this.accessOrder.clear();
        this.accessCounter = 0;
    }

    get size(): number {
        return this.nodes.size;
    }
}
