'use client'

import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { PageParams } from '../types/page'

type RuntimeParamsHook = () => PageParams
let runtimeParamsHook: RuntimeParamsHook = () => ({})

export function registerRuntimeParamsHook(hook: RuntimeParamsHook) {
    runtimeParamsHook = hook
}

type ParamsContextValue = {
    params: PageParams
}

// Safe context creation for environments where createContext might be missing (e.g. some RSC contexts)
const SafeContext = typeof createContext === 'function' ? createContext<ParamsContextValue | null>(null) : null

export const ParamsContext = SafeContext

export function ParamsProvider({ children, params }: { children: ReactNode; params: PageParams }) {
    if (!ParamsContext) {
        // If context is not available, just render children
        return <>{children}</>
    }
    const runtimeParams = runtimeParamsHook()
    const effectiveParams = useMemo(() => ({ ...params, ...runtimeParams }), [params, runtimeParams])
    return <ParamsContext.Provider value={{ params: effectiveParams }}>{children}</ParamsContext.Provider>
}

export function useParamsContext() {
    if (!ParamsContext) return null
    return useContext(ParamsContext)
}
