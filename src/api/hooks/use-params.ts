'use client'

import type { PageParams } from '../types/page'
import { useParamsContext } from './ParamsContext'

export function useParams<T extends PageParams = PageParams>(): T {
    const ctx = useParamsContext()
    if (!ctx) {
        if (process.env.NODE_ENV === 'development') {
            console.warn('useParams used outside ParamsProvider. Returning {}.')
        }
        return {} as T
    }
    return ctx.params as T
}
