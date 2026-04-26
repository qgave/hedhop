/** @internal */
export const ROUTER_LIMITS = {
    MAX_PATH_LENGTH: 2048,
    MAX_PATH_DEPTH: 20,
    MAX_PARAM_LENGTH: 256,
} as const;

interface MatchResult<T = unknown> {
    handler: T;
    params: Record<string, string>;
    pattern: string;
}

interface RadixNode<T> {
    children: Map<string, RadixNode<T>>;
    paramChild: RadixNode<T> | null;
    wildcardChild: RadixNode<T> | null;
    handler: T | null;
    /** Param/wildcard names in traversal order for the route ending at this node. */
    paramNames: string[] | null;
    pattern: string;
}

const safeDecode = (value: string): string | null => {
    try {
        return decodeURIComponent(value)
    } catch {
        return null
    }
};

const createNode = <T>(): RadixNode<T> => {
    return {
        children: new Map(),
        paramChild: null,
        wildcardChild: null,
        handler: null,
        paramNames: null,
        pattern: '',
    };
};

export class RadixTree<T = unknown> {
    private readonly root: RadixNode<T>;
    private routeCount: number = 0;

    constructor() {
        this.root = createNode<T>();
    }

    insert(path: string, handler: T): void {
        if (!path.startsWith('/')) path = '/' + path;

        const segments = this.parsePath(path);
        const paramNames: string[] = [];
        let node = this.root;

        for (const segment of segments) {
            if (segment.startsWith(':')) {
                paramNames.push(segment.slice(1));
                if (!node.paramChild) {
                    node.paramChild = createNode<T>();
                }
                node = node.paramChild;
            } else if (segment.startsWith('*')) {
                paramNames.push('*');
                if (!node.wildcardChild) {
                    node.wildcardChild = createNode<T>();
                }
                node = node.wildcardChild;
            } else {
                let child = node.children.get(segment);
                if (!child) {
                    child = createNode<T>();
                    node.children.set(segment, child);
                }
                node = child;
            }
        }

        const isNew = node.handler === null
        node.handler = handler
        node.paramNames = paramNames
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

        const values: string[] = [];
        const node = this.traverse(this.root, segments, 0, values);

        if (!node || node.handler === null) return null;

        const paramNames = node.paramNames ?? [];
        if (paramNames.length !== values.length || paramNames.some(name => !name)) {
            return null;
        }

        const params: Record<string, string> = {};
        for (let i = 0; i < paramNames.length; i++) {
            params[paramNames[i]] = values[i];
        }
        return { handler: node.handler, params, pattern: node.pattern };
    }

    private parsePath(path: string): string[] {
        path = path.replace(/^\/+|\/+$/g, '');
        if (path === '') return ['/'];
        return path.split('/').filter(s => s.length > 0);
    }

    private traverse(node: RadixNode<T>, segments: string[], index: number, values: string[]): RadixNode<T> | null {
        if (index === segments.length) return node.handler !== null ? node : null;

        const segment = segments[index];

        const staticChild = node.children.get(segment);
        if (staticChild) {
            const result = this.traverse(staticChild, segments, index + 1, values);
            if (result) return result;
        }

        if (node.paramChild) {
            const paramValue = safeDecode(segment);
            if (paramValue !== null && paramValue.length <= ROUTER_LIMITS.MAX_PARAM_LENGTH) {
                values.push(paramValue);
                const result = this.traverse(node.paramChild, segments, index + 1, values);
                if (result) return result;
                values.pop();
            }
        }

        if (node.wildcardChild) {
            const wildcard = safeDecode(segments.slice(index).join('/'));
            if (wildcard === null) return null;
            values.push(wildcard);
            const result = this.traverse(node.wildcardChild, segments, segments.length, values);
            if (result) return result;
            values.pop();
        }

        return null;
    }

    getStats(): { routeCount: number; nodeCount: number } {
        let nodeCount = 0;

        const traverse = (node: RadixNode<T>) => {
            nodeCount++;
            for (const child of node.children.values()) traverse(child);
            if (node.paramChild) traverse(node.paramChild);
            if (node.wildcardChild) traverse(node.wildcardChild);
        };

        traverse(this.root);
        return { routeCount: this.routeCount, nodeCount };
    }
}
