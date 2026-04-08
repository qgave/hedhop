'use client'

// Client-side navigation: does NOT match routes. The router engine lives in ../router.
export {
    navigate,
    prefetch,
    onNavigate,
    isReady,
    getNavigationState,
    onNavigationStateChange,
    onPrefetchCacheInvalidated,
} from './client.js'
