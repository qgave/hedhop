'use client'

import { useMemo, useSyncExternalStore } from 'react'
import { onNavigationStateChange } from '../navigation/client'
import { getRequestContextStore } from './use-navigation-state'

export interface Location {
    pathname: string
    search: string
    hash: string
}

const EMPTY_LOCATION: Location = Object.freeze({ pathname: '', search: '', hash: '' })

const createLocation = (pathname: string, search: string, hash: string): Location =>
    ({ pathname, search, hash })

let cachedClientKey = ''
let cachedClientLocation: Location = EMPTY_LOCATION

const readClientLocation = (includeHash: boolean): Location => {
    const { pathname, search, hash } = window.location
    const effectiveHash = includeHash ? hash : ''
    const key = `${pathname}\u0000${search}\u0000${effectiveHash}`
    if (key === cachedClientKey) return cachedClientLocation
    cachedClientKey = key
    cachedClientLocation = createLocation(pathname, search, effectiveHash)
    return cachedClientLocation
}

const serverLocations = new WeakMap<Request, Location>()

const getServerSnapshot = (): Location => {
    if (typeof window !== 'undefined') {
        // server can't know the fragment: hide it during hydration so the first client render matches SSR, then reveal it
        return readClientLocation(false)
    }

    const request = getRequestContextStore()?.request
    if (!request) return EMPTY_LOCATION

    const cached = serverLocations.get(request)
    if (cached) return cached

    try {
        const url = new URL(request.url)
        const pathname = url.pathname.endsWith('.rsc')
            ? url.pathname.slice(0, -4) || '/'
            : url.pathname
        const location = createLocation(pathname, url.search, '')
        serverLocations.set(request, location)
        return location
    } catch {
        return EMPTY_LOCATION
    }
}

const getClientSnapshot = (): Location => {
    if (typeof window === 'undefined') return EMPTY_LOCATION
    return readClientLocation(true)
}

const subscribeLocation = (onStoreChange: () => void): (() => void) => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}

    const unsubscribeNavigation = onNavigationStateChange(() => onStoreChange())
    const handleLocationChange = () => onStoreChange()
    window.addEventListener('hashchange', handleLocationChange)
    window.addEventListener('popstate', handleLocationChange)

    return () => {
        unsubscribeNavigation()
        window.removeEventListener('hashchange', handleLocationChange)
        window.removeEventListener('popstate', handleLocationChange)
    }
}

export const useLocation = (): Location =>
    // listen to the nav store plus raw history/hash events so non-SPA popstate/hash changes show up too
    useSyncExternalStore(subscribeLocation, getClientSnapshot, getServerSnapshot)

/** Params are memoized by search string; treat them as read-only. */
export const useSearchParams = (): URLSearchParams => {
    const { search } = useLocation()
    return useMemo(() => new URLSearchParams(search), [search])
}

export const useHash = (): string => useLocation().hash
