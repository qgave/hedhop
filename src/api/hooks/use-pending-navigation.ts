'use client'

import { useNavigationState } from './use-navigation-state'

export function usePendingNavigation(): boolean {
    const { isPending } = useNavigationState()
    return isPending
}
