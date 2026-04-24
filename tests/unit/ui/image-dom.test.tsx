// @vitest-environment jsdom

import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { createRef } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Image } from '../../../src/ui/Image'

const originalComplete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete')

const stubImagesNotComplete = () => {
    Object.defineProperty(HTMLImageElement.prototype, 'complete', {
        configurable: true,
        get: () => false,
    })
}

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    if (originalComplete) Object.defineProperty(HTMLImageElement.prototype, 'complete', originalComplete)
})

describe('Image (DOM)', () => {
    it('hydrates a blurred image without hiding the real image and reveals on load', () => {
        stubImagesNotComplete()
        const element = <Image src="/full.png" alt="Cat" blur="/tiny.png" />
        const html = renderToStaticMarkup(element)
        const container = document.createElement('div')
        container.innerHTML = html
        document.body.appendChild(container)
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        let root: ReturnType<typeof hydrateRoot> | undefined

        try {
            act(() => {
                root = hydrateRoot(container, element)
            })
            expect(errorSpy).not.toHaveBeenCalled()

            const real = container.querySelector<HTMLImageElement>('img[alt="Cat"]')
            const placeholder = container.querySelector<HTMLImageElement>('img[aria-hidden]')
            expect(real).not.toBeNull()
            expect(placeholder).not.toBeNull()
            expect(real?.style.opacity).not.toBe('0')
            expect(placeholder?.style.opacity).toBe('1')

            fireEvent.load(real!)
            expect(placeholder?.style.opacity).toBe('0')
        } finally {
            act(() => root?.unmount())
            container.remove()
        }
    })

    it('resets ready state when src changes and reveals on error', () => {
        stubImagesNotComplete()
        const onError = vi.fn()
        const { container, rerender } = render(
            <Image src="/one.png" alt="Photo" blur="/one-blur.png" onError={onError} />
        )

        const placeholder = () => container.querySelector<HTMLImageElement>('img[aria-hidden]')!
        const real = () => container.querySelector<HTMLImageElement>('img[alt="Photo"]')!

        expect(placeholder().style.opacity).toBe('1')
        fireEvent.load(real())
        expect(placeholder().style.opacity).toBe('0')

        rerender(<Image src="/two.png" alt="Photo" blur="/two-blur.png" onError={onError} />)
        expect(placeholder().style.opacity).toBe('1')

        fireEvent.error(real())
        expect(placeholder().style.opacity).toBe('0')
        expect(onError).toHaveBeenCalledTimes(1)
    })

    it('forwards load and error events without a blur placeholder', () => {
        const onLoad = vi.fn()
        const onError = vi.fn()
        const { container } = render(
            <Image src="/plain.png" alt="Plain" onLoad={onLoad} onError={onError} />
        )

        expect(container.querySelector('img[aria-hidden]')).toBeNull()
        const real = container.querySelector<HTMLImageElement>('img[alt="Plain"]')!
        fireEvent.load(real)
        fireEvent.error(real)
        expect(onLoad).toHaveBeenCalledTimes(1)
        expect(onError).toHaveBeenCalledTimes(1)
        expect(real.style.opacity).toBe('')
    })

    it('reveals a cached image after hydration without a load event', () => {
        Object.defineProperty(HTMLImageElement.prototype, 'complete', {
            configurable: true,
            get: () => true,
        })
        const element = <Image src="/cached.png" alt="Cached" blur="/cached-blur.png" />
        const html = renderToStaticMarkup(element)
        const container = document.createElement('div')
        container.innerHTML = html
        document.body.appendChild(container)
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        let root: ReturnType<typeof hydrateRoot> | undefined

        try {
            act(() => {
                root = hydrateRoot(container, element)
            })
            expect(errorSpy).not.toHaveBeenCalled()

            const real = container.querySelector<HTMLImageElement>('img[alt="Cached"]')
            const placeholder = container.querySelector<HTMLImageElement>('img[aria-hidden]')
            expect(real).not.toBeNull()
            expect(placeholder).not.toBeNull()
            expect(placeholder?.style.opacity).toBe('0')
        } finally {
            act(() => root?.unmount())
            container.remove()
        }
    })

    it('forwards callback and object refs to the real image element', () => {
        const callbackRef = vi.fn()
        const { container, unmount } = render(
            <Image ref={callbackRef} src="/photo.png" alt="Photo" blur="/photo-blur.png" />
        )
        const real = container.querySelector<HTMLImageElement>('img[alt="Photo"]')!

        expect(callbackRef).toHaveBeenCalledWith(real)
        unmount()
        expect(callbackRef).toHaveBeenLastCalledWith(null)

        const objectRef = createRef<HTMLImageElement>()
        const second = render(
            <Image ref={objectRef} src="/photo-two.png" alt="Photo Two" blur="/photo-two-blur.png" />
        )
        const realTwo = second.container.querySelector<HTMLImageElement>('img[alt="Photo Two"]')!

        expect(objectRef.current).toBe(realTwo)
    })

    it('forwards onLoad and reveals the placeholder when blur is present', () => {
        stubImagesNotComplete()
        const onLoad = vi.fn()
        const { container } = render(
            <Image src="/full.png" alt="Full" blur="/tiny.png" onLoad={onLoad} />
        )
        const real = container.querySelector<HTMLImageElement>('img[alt="Full"]')!
        const placeholder = container.querySelector<HTMLImageElement>('img[aria-hidden]')!

        expect(placeholder.style.opacity).toBe('1')
        fireEvent.load(real)

        expect(onLoad).toHaveBeenCalledTimes(1)
        expect(onLoad.mock.calls[0][0].target).toBe(real)
        expect(placeholder.style.opacity).toBe('0')
    })
})
