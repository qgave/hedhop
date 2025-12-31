'use client'

import React, { useEffect, useRef, useState } from 'react'
import type { ReactNode, ComponentType } from 'react'
import type { HydrationStrategy } from '../../runtime/hydration/micro'
import { serializeProps } from '../../shared/utils/serialization'
import { getHydrationStrategy } from '../../runtime/hydration/strategy-registry'

export { deserializeProps } from '../../shared/utils/serialization'

type LazyComponent<T> = ComponentType<T> | (() => Promise<{ default: ComponentType<T> }>)

export interface IslandProps<T = Record<string, unknown>> {
    children: ReactNode
    strategy?: HydrationStrategy | (string & {})
    id?: string
    fallback?: ReactNode
    component?: LazyComponent<T>
    props?: T
    className?: string
    style?: React.CSSProperties
    onError?: (err: Error) => void
}

function useIslandLoader<T>(
    ref: React.RefObject<HTMLDivElement | null>,
    strategy: HydrationStrategy | (string & {}),
    loader?: LazyComponent<T>,
    onError?: (err: Error) => void
) {
    const [Component, setComponent] = useState<ComponentType<T> | null>(null)

    useEffect(() => {
        if (!ref.current || Component || !loader) return

        const load = async () => {
            try {
                const isLazy = typeof loader === 'function' && !('render' in loader)
                const mod = isLazy
                    ? await (loader as () => Promise<{ default: ComponentType<T> }>)()
                    : { default: loader as ComponentType<T> }
                setComponent(() => mod.default)
            } catch (e) {
                onError?.(e instanceof Error ? e : new Error(String(e)))
            }
        }

        const handler = getHydrationStrategy(strategy)
        if (handler) return handler(load, ref)
        load()
    }, [strategy, loader, Component, onError])

    return Component
}

export function Island<T = Record<string, unknown>>({
    children,
    strategy = 'visible',
    id,
    fallback,
    component,
    props: componentProps,
    className,
    style,
    onError
}: IslandProps<T>) {
    const ref = useRef<HTMLDivElement>(null)
    const Component = useIslandLoader(ref, strategy, component, onError)

    const islandId = id ?? `island-${Math.random().toString(36).slice(2, 9)}`
    const serialized = componentProps ? serializeProps(componentProps) : null

    return (
        <>
            <div
                ref={ref}
                className={className}
                style={style}
                data-island
                data-hydrate={strategy}
                data-island-id={islandId}
            >
                {Component ? <Component {...(componentProps as T & React.JSX.IntrinsicAttributes)} /> : (fallback ?? children)}
            </div>
            {serialized && (
                <script
                    type="application/json"
                    data-island-props={islandId}
                    dangerouslySetInnerHTML={{ __html: serialized }}
                />
            )}
        </>
    )
}

