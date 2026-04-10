'use client'

import { useEffect, useRef } from 'react'
import { onNavigate, onNavigationStateChange } from '../navigation'

type AnalyticsCallback = (pathname: string) => void

export const usePageView = (callback: AnalyticsCallback): void => {
    const cb = useRef(callback)

    useEffect(() => {
        cb.current = callback
    }, [callback])

    useEffect(() => {
        cb.current(window.location.pathname)
        return onNavigate((pathname) => {
            cb.current(pathname)
        })
    }, [])
}

export const useNavigationTiming = (callback: (durationMs: number, pathname: string) => void): void => {
    const cb = useRef(callback)

    useEffect(() => {
        cb.current = callback
    }, [callback])

    useEffect(() => {
        let startedAt: number | null = null

        return onNavigationStateChange(({ isPending, currentPath }) => {
            if (isPending) {
                startedAt = performance.now()
                return
            }

            if (startedAt === null) return
            const duration = performance.now() - startedAt
            startedAt = null
            cb.current(duration, currentPath)
        })
    }, [])
}
