'use client'

import { useSyncExternalStore } from 'react'
import { getCurrentParams, subscribeParams } from '../navigation/params'
import type { PageParams } from '../types/page'
import { getRequestContextStore } from './use-navigation-state'

const EMPTY_PARAMS: PageParams = Object.freeze({})

const getServerSnapshot = (): PageParams => {
    if (typeof window !== 'undefined') return getCurrentParams()

    const store = getRequestContextStore()
    return store?.params ?? EMPTY_PARAMS
}

export const useParams = <T extends PageParams = PageParams>(): T =>
    useSyncExternalStore(subscribeParams, getCurrentParams, getServerSnapshot) as T
