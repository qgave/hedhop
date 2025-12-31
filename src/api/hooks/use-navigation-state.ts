'use client'

import { useSyncExternalStore } from 'react'
import { getNavigationState, onNavigationStateChange } from '../../runtime/router/client'
import type { NavigationState } from '../types'

const SSR: NavigationState = { isPending: false, currentPath: '' }
const ssrSnapshot = () => SSR

export function useNavigationState(): NavigationState {
    return useSyncExternalStore(onNavigationStateChange, getNavigationState, ssrSnapshot)
}
