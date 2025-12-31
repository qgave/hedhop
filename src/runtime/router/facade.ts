import type { Root } from 'react-dom/client';
import type { NavigationState, PageMetadata } from '../../api/types/index';
import { createSignal, createMemo } from '../reactivity/index';
import {
    navigate as clientNavigate,
    prefetch as clientPrefetch,
    setReactRoot as clientSetReactRoot,
    getReactRoot as clientGetReactRoot,
    isReady as clientIsReady,
    onNavigate as clientOnNavigate,
    getNavigationState as clientGetNavigationState,
    onNavigationStateChange as clientOnNavigationStateChange
} from './client';

export const setReactRoot = clientSetReactRoot;
export const getReactRoot = clientGetReactRoot;
export const isReady = clientIsReady;
export const navigate = clientNavigate;
export const prefetch = clientPrefetch;
export const onNavigate = clientOnNavigate;

const [pending, setPending] = createSignal(false);
const [path, setPath] = createSignal(typeof window !== 'undefined' ? window.location.pathname : '/');

const getNavigationState = createMemo<NavigationState>(() => ({ isPending: pending(), currentPath: path() }));

clientOnNavigationStateChange((state) => {
    setPending(state.isPending);
    setPath(state.currentPath);
});

export { getNavigationState };

export function onNavigationStateChange(listener: (state: NavigationState) => void): () => void {
    return clientOnNavigationStateChange(listener);
}
