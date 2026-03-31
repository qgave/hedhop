'use client'

import type { NavigationState } from '../types';

type NavigationListener = (pathname: string) => void;
type NavigationStateListener = (state: NavigationState) => void;

const navigationListeners = new Set<NavigationListener>();
const stateListeners = new Set<NavigationStateListener>();

let cachedState: NavigationState = {
    isPending: false,
    currentPath: typeof window !== 'undefined' ? window.location.pathname : '/'
};

const notifyListeners = <T,>(listeners: Set<(value: T) => void>, value: T): void => {
    for (const listener of listeners) {
        try {
            listener(value);
        } catch (error) {
            console.error('[Hedhop] Navigation listener failed:', error);
        }
    }
};

export const updateNavigationState = (pending: boolean, path?: string): void => {
    cachedState = {
        isPending: pending,
        currentPath: path || cachedState.currentPath
    };
    notifyListeners(stateListeners, cachedState);
};

export const getNavigationState = (): NavigationState => cachedState;

export const onNavigationStateChange = (listener: NavigationStateListener): () => void => {
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
};

export const onNavigate = (listener: NavigationListener): () => void => {
    navigationListeners.add(listener);
    return () => navigationListeners.delete(listener);
};

export const emitNavigation = (pathname: string): void => {
    notifyListeners(navigationListeners, pathname);
};
