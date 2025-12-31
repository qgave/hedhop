export const enum NodeType {
    STATIC = 0,
    PARAM = 1,
    WILDCARD = 2,
    ROOT = 3,
}

export const ROUTER_LIMITS = {
    MAX_PATH_LENGTH: 2048,
    MAX_PATH_DEPTH: 20,
    MAX_PARAM_LENGTH: 256,
} as const;

export interface MatchResult<T = unknown> {
    handler: T;
    params: Record<string, string>;
    pattern: string;
}

interface RadixNode<T> {
    readonly type: NodeType;
    segment: string;
    children: Map<string, RadixNode<T>>;
    paramChild: RadixNode<T> | null;
    wildcardChild: RadixNode<T> | null;
    handler: T | null;
    paramName: string | null;
    pattern: string;
}

function createNode<T>(type: NodeType, segment: string): RadixNode<T> {
    return {
        type,
        segment,
        children: new Map(),
        paramChild: null,
        wildcardChild: null,
        handler: null,
        paramName: null,
        pattern: '',
    };
}

export class RadixTree<T = unknown> {
    private readonly root: RadixNode<T>;
    private routeCount: number = 0;

    constructor() {
        this.root = createNode<T>(NodeType.ROOT, '');
    }

    insert(path: string, handler: T): void {
        if (!path.startsWith('/')) path = '/' + path;

        const segments = this.parsePath(path);
        let node = this.root;

        for (const segment of segments) {
            if (segment.startsWith(':')) {
                const paramName = segment.slice(1);
                if (!node.paramChild) {
                    node.paramChild = createNode<T>(NodeType.PARAM, segment);
                    node.paramChild.paramName = paramName;
                }
                node = node.paramChild;
            } else if (segment === '*' || segment.startsWith('*')) {
                if (!node.wildcardChild) {
                    node.wildcardChild = createNode<T>(NodeType.WILDCARD, segment);
                }
                node = node.wildcardChild;
            } else {
                let child = node.children.get(segment);
                if (!child) {
                    child = createNode<T>(NodeType.STATIC, segment);
                    node.children.set(segment, child);
                }
                node = child;
            }
        }

        const isNew = node.handler === null
        node.handler = handler
        node.pattern = path
        if (isNew) this.routeCount++
    }

    lookup(path: string): MatchResult<T> | null {
        if (path.length > ROUTER_LIMITS.MAX_PATH_LENGTH) {
            return null;
        }

        if (!path.startsWith('/')) path = '/' + path;

        const segments = this.parsePath(path);

        if (segments.length > ROUTER_LIMITS.MAX_PATH_DEPTH) {
            return null;
        }

        const params: Record<string, string> = {};
        const node = this.traverse(this.root, segments, 0, params);

        if (node && node.handler !== null) {
            return { handler: node.handler, params, pattern: node.pattern };
        }
        return null;
    }

    private parsePath(path: string): string[] {
        path = path.replace(/^\/+|\/+$/g, '');
        if (path === '') return ['/'];
        return path.split('/').filter(s => s.length > 0);
    }

    private traverse(node: RadixNode<T>, segments: string[], index: number, params: Record<string, string>): RadixNode<T> | null {
        if (index === segments.length) return node.handler !== null ? node : null;

        const segment = segments[index];

        const staticChild = node.children.get(segment);
        if (staticChild) {
            const result = this.traverse(staticChild, segments, index + 1, params);
            if (result) return result;
        }

        if (node.paramChild) {
            const paramName = node.paramChild.paramName
            if (!paramName) return null // integrity check

            const paramValue = decodeURIComponent(segment);
            if (paramValue.length > ROUTER_LIMITS.MAX_PARAM_LENGTH) {
                return null;
            }
            params[paramName] = paramValue;
            const result = this.traverse(node.paramChild, segments, index + 1, params);
            if (result) return result;
            delete params[paramName];
        }

        if (node.wildcardChild) {
            params['*'] = decodeURIComponent(segments.slice(index).join('/'));
            return node.wildcardChild;
        }

        return null;
    }

    getStats(): { routeCount: number; nodeCount: number; maxDepth: number; avgDepth: number } {
        let nodeCount = 0, maxDepth = 0, totalDepth = 0, leafCount = 0;

        const traverse = (node: RadixNode<T>, depth: number) => {
            nodeCount++;
            if (node.handler !== null) {
                leafCount++;
                totalDepth += depth;
                maxDepth = Math.max(maxDepth, depth);
            }
            for (const child of node.children.values()) traverse(child, depth + 1);
            if (node.paramChild) traverse(node.paramChild, depth + 1);
            if (node.wildcardChild) traverse(node.wildcardChild, depth + 1);
        };

        traverse(this.root, 0);
        return { routeCount: this.routeCount, nodeCount, maxDepth, avgDepth: leafCount > 0 ? totalDepth / leafCount : 0 };
    }

    clear(): void {
        this.root.children.clear();
        this.root.paramChild = null;
        this.root.wildcardChild = null;
        this.root.handler = null;
        this.routeCount = 0;
    }
}
