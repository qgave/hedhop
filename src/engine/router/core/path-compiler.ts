
export interface CompiledPath {
    pattern: string;
    segments: PathSegment[];
    paramNames: string[];
    hasWildcard: boolean;
    staticPrefix: string;
}

export interface PathSegment {
    type: 'static' | 'param' | 'wildcard';
    value: string;
    paramName?: string;
    optional?: boolean;
}

export function compilePath(pattern: string): CompiledPath {
    pattern = normalizePath(pattern);

    const segments: PathSegment[] = [];
    const paramNames: string[] = [];
    let hasWildcard = false;
    let staticPrefix = '';
    let foundDynamic = false;

    const parts = pattern === '/' ? ['/'] : pattern.split('/').filter(p => p.length > 0);

    for (const part of parts) {
        if (part.startsWith(':')) {
            const paramName = parseParamName(part);
            const optional = part.endsWith('?');

            segments.push({
                type: 'param',
                value: part,
                paramName,
                optional,
            });

            paramNames.push(paramName);
            foundDynamic = true;

        } else if (part === '*' || part.startsWith('*')) {
            segments.push({
                type: 'wildcard',
                value: part,
            });

            hasWildcard = true;
            foundDynamic = true;

        } else {
            segments.push({
                type: 'static',
                value: part,
            });

            if (!foundDynamic) {
                staticPrefix += '/' + part;
            }
        }
    }

    return {
        pattern,
        segments,
        paramNames,
        hasWildcard,
        staticPrefix: staticPrefix || '/',
    };
}

function parseParamName(segment: string): string {
    let name = segment.slice(1);
    if (name.endsWith('?')) {
        name = name.slice(0, -1);
    }
    return name;
}

export function normalizePath(path: string): string {
    if (!path.startsWith('/')) {
        path = '/' + path;
    }

    if (path.length > 1 && path.endsWith('/')) {
        path = path.slice(0, -1);
    }

    path = path.replace(/\/+/g, '/');

    return path;
}

export function matchPattern(
    compiled: CompiledPath,
    path: string
): { matches: boolean; params: Record<string, string> } {
    path = normalizePath(path);

    const pathParts = path === '/' ? ['/'] : path.split('/').filter(p => p.length > 0);
    const params: Record<string, string> = {};

    let segmentIndex = 0;
    let pathIndex = 0;

    while (segmentIndex < compiled.segments.length && pathIndex < pathParts.length) {
        const segment = compiled.segments[segmentIndex];
        const pathPart = pathParts[pathIndex];

        if (segment.type === 'static') {
            if (segment.value !== pathPart) {
                return { matches: false, params: {} };
            }
            segmentIndex++;
            pathIndex++;

        } else if (segment.type === 'param') {
            if (segment.paramName) params[segment.paramName] = decodeURIComponent(pathPart);
            segmentIndex++;
            pathIndex++;

        } else if (segment.type === 'wildcard') {
            const remaining = pathParts.slice(pathIndex).join('/');
            params['*'] = decodeURIComponent(remaining);
            return { matches: true, params };
        }
    }

    if (segmentIndex === compiled.segments.length && pathIndex === pathParts.length) {
        return { matches: true, params };
    }
    while (segmentIndex < compiled.segments.length) {
        const segment = compiled.segments[segmentIndex];
        if (segment.optional) {
            segmentIndex++;
        } else {
            break;
        }
    }

    if (segmentIndex === compiled.segments.length) {
        return { matches: true, params };
    }

    return { matches: false, params: {} };
}

export function validatePattern(pattern: string): { valid: boolean; error?: string } {
    try {
        if (pattern.includes('//')) {
            return { valid: false, error: 'Pattern contains consecutive slashes' };
        }

        const compiled = compilePath(pattern);

        const wildcardIndex = compiled.segments.findIndex(s => s.type === 'wildcard');
        if (wildcardIndex !== -1 && wildcardIndex !== compiled.segments.length - 1) {
            return { valid: false, error: 'Wildcard must be at end of pattern' };
        }

        const paramNames = compiled.paramNames;
        const uniqueParams = new Set(paramNames);
        if (paramNames.length !== uniqueParams.size) {
            return { valid: false, error: 'Duplicate parameter names' };
        }

        return { valid: true };
    } catch (error) {
        return {
            valid: false,
            error: error instanceof Error ? error.message : 'Unknown error'
        };
    }
}

export function comparePatternPriority(a: CompiledPath, b: CompiledPath): number {
    const aScore = calculatePriorityScore(a);
    const bScore = calculatePriorityScore(b);

    if (aScore < bScore) return -1;
    if (aScore > bScore) return 1;

    if (a.segments.length > b.segments.length) return -1;
    if (a.segments.length < b.segments.length) return 1;

    return 0;
}

function calculatePriorityScore(compiled: CompiledPath): number {
    let score = 0;

    for (const segment of compiled.segments) {
        if (segment.type === 'param') score += 1;
        else if (segment.type === 'wildcard') score += 100;
    }

    return score;
}
