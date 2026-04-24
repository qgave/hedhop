'use client';

import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import type { ImgHTMLAttributes } from 'react';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'loading'> & {
    src: string;
    alt: string;
    loading?: 'lazy' | 'eager';
    blur?: string;
    priority?: boolean;
};

export type ImageProps = Props;

export const Image = forwardRef<HTMLImageElement, Props>(function Image(props, fwd) {
    const {
        src,
        alt,
        width,
        height,
        loading = 'lazy',
        blur,
        priority,
        fetchPriority,
        style,
        className,
        onLoad,
        onError,
        ...rest
    } = props;

    // track which src finished loading; comparing to src resets state right away when src changes
    const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);
    const ready = blur ? loadedSrc === src : true;

    const reveal = () => {
        if (!blur) return;
        setLoadedSrc(src);
    };

    const setRef = useCallback((node: HTMLImageElement | null) => {
        imgRef.current = node;
        if (typeof fwd === 'function') fwd(node);
        else if (fwd) fwd.current = node;
    }, [fwd]);

    useEffect(() => {
        if (!blur) return;
        const node = imgRef.current;
        // cached images may finish before hydration and never fire 'load', so also check the DOM
        if (node?.complete) setLoadedSrc(src);
    }, [blur, src]);

    return (
        <span style={{ display: 'inline-block', position: 'relative', width, height }}>
            <img
                ref={setRef}
                src={src}
                alt={alt}
                width={width}
                height={height}
                loading={priority ? undefined : loading}
                fetchPriority={priority ? 'high' : fetchPriority}
                onLoad={e => {
                    reveal();
                    onLoad?.(e);
                }}
                onError={e => {
                    reveal();
                    onError?.(e);
                }}
                style={{
                    ...style,
                    width: '100%',
                    height: '100%',
                }}
                className={className}
                {...rest}
            />
            {blur && (
                <img
                    src={blur}
                    alt=""
                    aria-hidden
                    style={{
                        position: 'absolute',
                        inset: 0,
                        width: '100%',
                        height: '100%',
                        objectFit: style?.objectFit,
                        objectPosition: style?.objectPosition,
                        filter: 'blur(20px)',
                        transform: 'scale(1.1)',
                        opacity: ready ? 0 : 1,
                        transition: 'opacity .3s',
                        pointerEvents: 'none',
                    }}
                />
            )}
        </span>
    );
});
