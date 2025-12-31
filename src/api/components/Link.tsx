'use client'

import { forwardRef, useRef, useEffect } from 'react'
import type { ReactNode, AnchorHTMLAttributes } from 'react'
import { globalDelegator } from '../../runtime/router/delegator'
import { usePathname } from '../hooks/index'
import { linkPrefetcher } from '../hooks/use-preload-links'

export type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
    href: string
    children: ReactNode
    prefetch?: boolean
    replace?: boolean
    scroll?: boolean
    activeClass?: string
}

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(props, fwd) {
    const { href, children, prefetch = true, replace = false, scroll = true, activeClass, className, ...rest } = props
    const path = usePathname()
    const active = path === href || (href !== '/' && path.startsWith(href))

    const internalRef = useRef<HTMLAnchorElement>(null)

    useEffect(() => {
        if (!prefetch || !internalRef.current) return
        linkPrefetcher.register(internalRef.current)
        const el = internalRef.current
        return () => linkPrefetcher.unregister(el)
    }, [prefetch])

    return (
        <a
            ref={node => {
                internalRef.current = node
                if (node) globalDelegator.observe(node)
                if (typeof fwd === 'function') fwd(node)
                else if (fwd) fwd.current = node
            }}
            href={href}
            data-hedhop-link
            data-replace={replace}
            data-scroll={scroll}
            className={[className, active && activeClass].filter(Boolean).join(' ') || undefined}
            {...rest}
        >
            {children}
        </a>
    )
})

