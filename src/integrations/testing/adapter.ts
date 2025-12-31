export interface MockFn<TArgs extends unknown[] = unknown[], TReturn = unknown> {
    (...args: TArgs): TReturn;
    mockReturnValue(value: TReturn): this;
    mockResolvedValue(value: TReturn extends Promise<infer U> ? U : TReturn): this;
    mockRejectedValue(error: unknown): this;
    mockImplementation(fn: (...args: TArgs) => TReturn): this;
    mockClear(): this;
    mockReset(): this;
    mock: { calls: TArgs[]; results: Array<{ type: 'return' | 'throw'; value: unknown }> };
}

export interface ModuleMocker {
    mock(modulePath: string, factory?: () => unknown): void;
    unmock(modulePath: string): void;
    resetAllMocks(): void;
}

interface VitestGlobal {
    vi: {
        fn: <T extends unknown[] = unknown[], R = unknown>() => MockFn<T, R>;
        mock: (path: string, factory?: () => unknown) => void;
        doMock: (path: string, factory?: () => unknown) => void;
        unmock: (path: string) => void;
        doUnmock: (path: string) => void;
        resetAllMocks: () => void;
    }
}

interface JestGlobal {
    jest: {
        fn: <T extends unknown[] = unknown[], R = unknown>() => MockFn<T, R>;
        mock: (path: string, factory?: () => unknown) => void;
        doMock: (path: string, factory?: () => unknown) => void;
        unmock: (path: string) => void;
        doUnmock: (path: string) => void;
        resetAllMocks: () => void;
    }
}

export interface TestRunnerAdapter {
    fn<TArgs extends unknown[] = unknown[], TReturn = unknown>(): MockFn<TArgs, TReturn>;
    mock: ModuleMocker;
    name: 'vitest' | 'jest' | 'none';
}

function createSimpleMock<TArgs extends unknown[] = unknown[], TReturn = unknown>(): MockFn<TArgs, TReturn> {
    let returnValue: TReturn;
    let resolvedValue: unknown;
    let rejectedValue: unknown;
    let implementation: ((...args: TArgs) => TReturn) | null = null;

    const mockFn = function (...args: TArgs): TReturn {
        mockFn.mock.calls.push(args);
        try {
            let result: TReturn;
            if (implementation) {
                result = implementation(...args);
            } else if (rejectedValue !== undefined) {
                throw rejectedValue;
            } else if (resolvedValue !== undefined) {
                result = Promise.resolve(resolvedValue) as TReturn;
            } else {
                result = returnValue;
            }
            mockFn.mock.results.push({ type: 'return', value: result });
            return result;
        } catch (e) {
            mockFn.mock.results.push({ type: 'throw', value: e });
            throw e;
        }
    } as MockFn<TArgs, TReturn>;

    mockFn.mock = { calls: [], results: [] };

    mockFn.mockReturnValue = (value: TReturn) => {
        returnValue = value;
        return mockFn;
    };

    mockFn.mockResolvedValue = (value) => {
        resolvedValue = value;
        return mockFn;
    };

    mockFn.mockRejectedValue = (error) => {
        rejectedValue = error;
        return mockFn;
    };

    mockFn.mockImplementation = (fn: (...args: TArgs) => TReturn) => {
        implementation = fn;
        return mockFn;
    };

    mockFn.mockClear = () => {
        mockFn.mock.calls = [];
        mockFn.mock.results = [];
        return mockFn;
    };

    mockFn.mockReset = () => {
        mockFn.mockClear();
        returnValue = undefined as TReturn;
        resolvedValue = undefined;
        rejectedValue = undefined;
        implementation = null;
        return mockFn;
    };

    return mockFn;
}

function detectTestRunner(): 'vitest' | 'jest' | 'none' {
    if (typeof globalThis !== 'undefined' && 'vi' in globalThis) return 'vitest';
    if (typeof globalThis !== 'undefined' && 'jest' in globalThis) return 'jest';
    return 'none';
}

function createVitestAdapter(): TestRunnerAdapter {
    const { vi } = globalThis as unknown as VitestGlobal;
    return {
        name: 'vitest',
        fn: () => vi.fn(),
        mock: {
            mock(path: string, factory?: () => unknown) {
                vi.doMock(path, factory);
            },
            unmock(path: string) {
                vi.doUnmock(path);
            },
            resetAllMocks() {
                vi.resetAllMocks();
            }
        }
    };
}

function createJestAdapter(): TestRunnerAdapter {
    const { jest } = globalThis as unknown as JestGlobal;
    return {
        name: 'jest',
        fn: () => jest.fn(),
        mock: {
            mock(path: string, factory?: () => unknown) {
                jest.doMock(path, factory);
            },
            unmock(path: string) {
                jest.doUnmock(path);
            },
            resetAllMocks() {
                jest.resetAllMocks();
            }
        }
    };
}

function createFallbackAdapter(): TestRunnerAdapter {
    const mockedModules = new Map<string, unknown>();
    return {
        name: 'none',
        fn: createSimpleMock,
        mock: {
            mock(path: string, factory?: () => unknown) {
                if (factory) mockedModules.set(path, factory());
            },
            unmock(path: string) {
                mockedModules.delete(path);
            },
            resetAllMocks() {
                mockedModules.clear();
            }
        }
    };
}

let cachedAdapter: TestRunnerAdapter | null = null;

export function getTestAdapter(): TestRunnerAdapter {
    if (cachedAdapter) return cachedAdapter;
    const runner = detectTestRunner();
    if (runner === 'vitest') {
        cachedAdapter = createVitestAdapter();
    } else if (runner === 'jest') {
        cachedAdapter = createJestAdapter();
    } else {
        cachedAdapter = createFallbackAdapter();
    }
    return cachedAdapter;
}

export function resetTestAdapter(): void {
    cachedAdapter = null;
}
