'use client'

import { forwardRef, useCallback } from 'react'
import type { ReactNode, AnchorHTMLAttributes } from 'react'
import { globalDelegator } from '../navigation/delegator'
import { setLinkMeta } from '../navigation/intent'
import { usePathname } from '../hooks/index'

export type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
    href: string
    children: ReactNode
    prefetch?: boolean
    replace?: boolean
    scroll?: boolean
    activeClass?: string
}

const EXTERNAL_HREF = /^[a-z][a-z\d+.-]*:/i

const normalizePathname = (pathname: string): string => {
    if (!pathname || pathname === '/') return '/'
    const trimmed = pathname.replace(/\/+$/, '')
    return trimmed || '/'
}

const resolveHrefPathname = (href: string): string | null => {
    if (!href || href.startsWith('#') || href.startsWith('//') || EXTERNAL_HREF.test(href)) return null
    try {
        return normalizePathname(new URL(href, 'http://hedhop.local').pathname)
    } catch {
        return normalizePathname(href.replace(/[?#].*$/, ''))
    }
}

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(props, fwd) {
    const { href, children, prefetch = true, replace = false, scroll = true, activeClass, className, ...rest } = props
    const path = usePathname()
    const currentPath = normalizePathname(path)
    const targetPath = resolveHrefPathname(href)
    const active =
        targetPath !== null &&
        (currentPath === targetPath || (targetPath !== '/' && currentPath.startsWith(`${targetPath}/`)))

    const setRef = useCallback(
        (node: HTMLAnchorElement | null) => {
            if (node) {
                setLinkMeta(node, { replace, scroll, prefetch })
                globalDelegator.observe(node)
            }
            if (typeof fwd === 'function') fwd(node)
            else if (fwd) fwd.current = node
        },
        [fwd, prefetch, replace, scroll]
    )

    return (
        <a
            ref={setRef}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={[className, active && activeClass].filter(Boolean).join(' ') || undefined}
            {...rest}
        >
            {children}
        </a>
    )
})
