'use client';

import { useSyncExternalStore, useCallback } from 'react';
import { getNavigationState, onNavigationStateChange } from '../router/facade';
import type { NavigationState, PageParams } from '../../api/types/index';

const SERVER_SNAPSHOT: NavigationState = { isPending: false, currentPath: '' };

export function useNavigationState(): NavigationState {
    const subscribe = useCallback((callback: () => void) => onNavigationStateChange(callback), []);
    const getSnapshot = useCallback(() => getNavigationState(), []);
    const getServerSnapshot = useCallback(() => SERVER_SNAPSHOT, []);
    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

let currentParams: PageParams = {};
const paramsListeners = new Set<() => void>();

export function setCurrentParams(params: PageParams): void {
    currentParams = params;
    paramsListeners.forEach(fn => fn());
}

function subscribeParams(cb: () => void) {
    paramsListeners.add(cb);
    return () => { paramsListeners.delete(cb); };
}

export function useParams<T extends PageParams = PageParams>(): T {
    return useSyncExternalStore(subscribeParams, () => currentParams, () => ({})) as T;
}

export function usePathname(): string { return useNavigationState().currentPath; }
export function usePendingNavigation(): boolean { return useNavigationState().isPending; }
