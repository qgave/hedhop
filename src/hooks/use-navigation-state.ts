'use client'

import { useSyncExternalStore } from 'react'
import { getNavigationState, onNavigationStateChange } from '../navigation/client'
import { requestContext } from '../request/context'
import type { NavigationState } from '../types'
import type { PageParams } from '../types/page'

const requestContextGetterKey = Symbol.for('hedhop.requestContext.getStore')

type RequestContextStore = {
    request: Request
    params?: PageParams
}

export const getRequestContextStore = (): RequestContextStore | undefined => {
    const local = requestContext.getStore()
    if (local) return local

    const scope = globalThis as unknown as Record<PropertyKey, unknown>
    const getter = scope[requestContextGetterKey]
    if (typeof getter !== 'function') return undefined
    try {
        return (getter as () => RequestContextStore | undefined)()
    } catch {
        return undefined
    }
}

const SSR: NavigationState = { isPending: false, currentPath: '' }
const snapshots = new Map<string, NavigationState>()

const serverPathname = (): string => {
    if (typeof window !== 'undefined') return window.location.pathname

    const request = getRequestContextStore()?.request
    if (!request) return ''
    try {
        const { pathname } = new URL(request.url)
        return pathname.endsWith('.rsc') ? pathname.slice(0, -4) || '/' : pathname
    } catch {
        return ''
    }
}

const snapshotFor = (currentPath: string): NavigationState => {
    if (!currentPath) return SSR
    const existing = snapshots.get(currentPath)
    if (existing) return existing
    const snapshot: NavigationState = { isPending: false, currentPath }
    if (snapshots.size >= 32) snapshots.clear()
    snapshots.set(currentPath, snapshot)
    return snapshot
}

const getServerSnapshot = (): NavigationState => {
    const currentPath = serverPathname()
    if (typeof window !== 'undefined') {
        const current = getNavigationState()
        if (!current.isPending && current.currentPath === currentPath) return current
    }
    return snapshotFor(currentPath)
}

export const useNavigationState = (): NavigationState =>
    useSyncExternalStore(onNavigationStateChange, getNavigationState, getServerSnapshot)
