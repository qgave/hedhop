// These modules are resolved at runtime by Vite, not at build time
import type { ComponentType, ReactNode } from 'react'
import type { RouterConfig } from './api/types/index'

declare module '@/app' {
    export const router: RouterConfig
    export const RootLayout: ComponentType<{ children: ReactNode }>
}
