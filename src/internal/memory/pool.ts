export interface PoolStats {
    poolSize: number;
    activeObjects: number;
    maxSize: number;
    totalCreated: number;
    totalAcquires: number;
    totalReleases: number;
}

export interface PoolOptions<T> {
    factory: () => T;
    reset: (obj: T) => void;
    initialSize?: number;
    maxSize?: number;
}

export class ObjectPool<T> {
    private readonly pool: T[] = [];
    private readonly factory: () => T;
    private readonly resetFn: (obj: T) => void;
    private readonly maxSize: number;
    private activeCount = 0;
    private totalCreated = 0;
    private totalAcquires = 0;
    private totalReleases = 0;

    constructor(options: PoolOptions<T>) {
        this.factory = options.factory;
        this.resetFn = options.reset;
        this.maxSize = options.maxSize ?? 100;

        const initialSize = options.initialSize ?? 10;
        for (let i = 0; i < initialSize; i++) {
            this.pool.push(this.factory());
            this.totalCreated++;
        }
    }

    acquire(): T {
        this.totalAcquires++;
        this.activeCount++;

        const cached = this.pool.pop();
        if (cached) return cached;

        this.totalCreated++;
        return this.factory();
    }

    release(obj: T): void {
        this.totalReleases++;
        this.activeCount--;

        if (this.pool.length < this.maxSize) {
            this.resetFn(obj);
            this.pool.push(obj);
        }
    }

    getStats(): PoolStats {
        return {
            poolSize: this.pool.length,
            activeObjects: this.activeCount,
            maxSize: this.maxSize,
            totalCreated: this.totalCreated,
            totalAcquires: this.totalAcquires,
            totalReleases: this.totalReleases,
        };
    }

    clear(): void {
        this.pool.length = 0;
        this.activeCount = 0;
    }
}

function clearObjectFast(obj: Record<string, unknown>): void {
    for (const key of Object.keys(obj)) {
        delete obj[key];
    }
}

export function createObjectPool<T extends object>(
    template: T,
    options: { initialSize?: number; maxSize?: number } = {}
): ObjectPool<T> {
    const keys = Object.keys(template) as (keyof T)[];
    const defaultValues = { ...template };

    return new ObjectPool<T>({
        factory: () => ({ ...template }),
        reset: (obj) => {
            for (const key of keys) {
                const defaultVal = defaultValues[key];
                if (typeof defaultVal === 'object' && defaultVal !== null) {
                    if (Array.isArray(defaultVal)) {
                        (obj[key] as unknown as unknown[]).length = 0;
                    } else {
                        clearObjectFast(obj[key] as Record<string, unknown>);
                    }
                } else {
                    obj[key] = defaultVal;
                }
            }
        },
        ...options,
    });
}
