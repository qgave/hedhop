'use client'

import { useNavigationState } from './use-navigation-state'

export const usePathname = (): string => {
    const { currentPath } = useNavigationState()

    return currentPath
}
