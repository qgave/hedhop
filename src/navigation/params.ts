'use client'

import type { PageParams } from '../types'

// plain store with no imports from navigation/client so there's no cycle
let currentParams: PageParams = {}
const paramsListeners = new Set<() => void>()

export const getCurrentParams = (): PageParams => currentParams

export const setCurrentParams = (params: PageParams): void => {
    currentParams = params
    paramsListeners.forEach((listener) => listener())
}

export const subscribeParams = (listener: () => void): () => void => {
    paramsListeners.add(listener)
    return () => {
        paramsListeners.delete(listener)
    }
}
