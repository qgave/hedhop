'use client'

import { useEffect, useRef } from 'react'
import { onNavigate } from '../../engine/router'

export type AnalyticsCallback = (pathname: string, metadata?: { title?: string; description?: string }) => void

export function usePageView(callback: AnalyticsCallback): void {
    const cb = useRef(callback)
    cb.current = callback

    useEffect(() => {
        cb.current(window.location.pathname)
        return onNavigate((pathname, metadata) => {
            cb.current(pathname, metadata ? { title: metadata.title, description: metadata.description } : undefined)
        })
    }, [])
}

export function useNavigationTiming(callback: (durationMs: number, pathname: string) => void): void {
    const cb = useRef(callback)
    cb.current = callback

    useEffect(() => {
        let start: number | null = null
        return onNavigate((pathname) => {
            if (start !== null) cb.current(performance.now() - start, pathname)
            start = performance.now()
        })
    }, [])
}
