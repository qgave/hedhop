'use client'

import React, { useEffect, useRef, useState } from 'react'
import type { ReactNode, ComponentType } from 'react'
import type { HydrationStrategy } from '../hydration/types'
import { getHydrationStrategy } from '../hydration/strategy-registry'

type IslandLoader<T> = () => Promise<{ default: ComponentType<T> }>

interface IslandSharedProps {
    children?: ReactNode
    strategy?: HydrationStrategy | (string & {})
    id?: string
    fallback?: ReactNode
    className?: string
    style?: React.CSSProperties
    onError?: (err: Error) => void
}

type ComponentPropsFor<T> = Record<string, never> extends T ? { props?: T } : { props: T }

export type IslandProps<T extends object = Record<string, unknown>> = IslandSharedProps &
    (
        | ({ component: ComponentType<T>; load?: IslandLoader<T>; loadKey?: string } & ComponentPropsFor<T>)
        | { component?: undefined; load?: IslandLoader<T>; loadKey?: string; props?: T }
    )

const functionIds = new WeakMap<Function, number>()
let nextFunctionId = 0

const getFunctionId = (fn: Function): number => {
    const existing = functionIds.get(fn)
    if (existing !== undefined) return existing
    const id = ++nextFunctionId
    functionIds.set(fn, id)
    return id
}

const getLoaderKey = <T,>(load: IslandLoader<T> | undefined, loadKey?: string): string => {
    if (loadKey !== undefined) return `key:${loadKey}`
    return load ? `id:${getFunctionId(load)}` : ''
}

const toError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)))

const useIslandLoader = <T extends object,>(
    ref: React.RefObject<HTMLDivElement | null>,
    strategy: HydrationStrategy | (string & {}),
    component: ComponentType<T> | undefined,
    load: IslandLoader<T> | undefined,
    loadKey: string | undefined,
    onError?: (err: Error) => void
) => {
    const [Loaded, setLoaded] = useState<ComponentType<T> | null>(null)
    const loadRef = useRef(load)
    const onErrorRef = useRef(onError)
    const loadedRef = useRef<{ signature: string; component: ComponentType<T> } | null>(null)
    const inFlightRef = useRef<{ signature: string; promise: Promise<ComponentType<T>> } | null>(null)
    const loadSignature = getLoaderKey(load, loadKey)
    const handler = getHydrationStrategy(strategy)

    useEffect(() => {
        loadRef.current = load
        onErrorRef.current = onError
    })

    useEffect(() => {
        if (!handler) return
        const reset = () => {
            loadedRef.current = null
            inFlightRef.current = null
            setLoaded(null)
        }

        if (component || !ref.current) {
            reset()
            return
        }

        const currentLoader = loadRef.current
        if (!currentLoader) {
            reset()
            return
        }

        if (loadedRef.current && loadedRef.current.signature !== loadSignature) {
            loadedRef.current = null
            setLoaded(null)
        }
        if (inFlightRef.current && inFlightRef.current.signature !== loadSignature) {
            inFlightRef.current = null
        }
        if (loadedRef.current?.signature === loadSignature) return

        let cancelled = false
        const run = () => {
            if (cancelled) return
            const loader = loadRef.current
            if (!loader) return

            let promise: Promise<ComponentType<T>>
            const existing = inFlightRef.current
            if (existing && existing.signature === loadSignature) {
                promise = existing.promise
            } else {
                try {
                    promise = Promise.resolve(loader()).then(mod => mod.default)
                } catch (err) {
                    if (!cancelled) onErrorRef.current?.(toError(err))
                    return
                }
                const entry = { signature: loadSignature, promise }
                inFlightRef.current = entry
                void promise.then(
                    () => {
                        if (inFlightRef.current === entry) inFlightRef.current = null
                    },
                    () => {
                        if (inFlightRef.current === entry) inFlightRef.current = null
                    }
                )
            }

            void promise.then(
                LoadedComponent => {
                    if (cancelled) return
                    loadedRef.current = { signature: loadSignature, component: LoadedComponent }
                    setLoaded(() => LoadedComponent)
                },
                (err: unknown) => {
                    if (cancelled) return
                    onErrorRef.current?.(toError(err))
                }
            )
        }

        const cleanup = handler(run, ref)
        return () => {
            cancelled = true
            cleanup?.()
        }
    }, [strategy, component, loadSignature])

    if (!handler) {
        throw new Error(`[Hedhop] Unknown hydration strategy: "${strategy}"`)
    }

    return component ?? Loaded
}

export const Island = <T extends object = Record<string, unknown>,>({
    children,
    strategy = 'visible',
    id,
    fallback,
    component,
    load,
    loadKey,
    props: componentProps,
    className,
    style,
    onError
}: IslandProps<T>) => {
    const ref = useRef<HTMLDivElement>(null)
    const Component = useIslandLoader(ref, strategy, component, load, loadKey, onError)

    return (
        <div
            ref={ref}
            id={id}
            className={className}
            style={style}
        >
            {Component ? React.createElement(Component, componentProps) : (fallback ?? children)}
        </div>
    )
}
