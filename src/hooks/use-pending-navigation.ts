'use client'

import { useNavigationState } from './use-navigation-state'

export const usePendingNavigation = (): boolean => {
    const { isPending } = useNavigationState()
    return isPending
}
