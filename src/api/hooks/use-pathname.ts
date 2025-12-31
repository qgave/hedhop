'use client'

import { useNavigationState } from './use-navigation-state'

export function usePathname(): string {
    const { currentPath } = useNavigationState()

    return currentPath
}
