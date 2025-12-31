'use client';

import { forwardRef, useState, useRef, useEffect } from 'react';
import type { ImgHTMLAttributes } from 'react';
import { lazyObserve } from '../../shared/utils/lazy-observer';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'loading'> & {
    src: string;
    alt: string;
    loading?: 'lazy' | 'eager';
    blur?: string;
    priority?: boolean;
};

export type ImageProps = Props;

export const Image = forwardRef<HTMLImageElement, Props>(function Image(props, fwd) {
    const { src, alt, width, height, loading = 'lazy', blur, priority, style, className, onLoad, ...rest } = props;

    const [ready, setReady] = useState(false);
    const [visible, setVisible] = useState(priority || loading === 'eager');
    const ref = useRef<HTMLImageElement>(null);

    useEffect(() => {
        if (visible || !ref.current) return;
        if (typeof IntersectionObserver === 'undefined') return setVisible(true);
        return lazyObserve(ref.current, () => setVisible(true));
    }, [visible]);

    const pending = blur && !ready;

    return (
        <span style={{ display: 'inline-block', position: 'relative', width, height }}>
            {pending && (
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
                        objectPosition: style?.objectPosition as string,
                        filter: 'blur(20px)',
                        transform: 'scale(1.1)',
                    }}
                />
            )}
            <img
                ref={node => {
                    ref.current = node;
                    if (typeof fwd === 'function') fwd(node);
                    else if (fwd) fwd.current = node;
                }}
                src={visible ? src : undefined}
                alt={alt}
                width={width}
                height={height}
                loading={priority ? undefined : loading}
                onLoad={e => { setReady(true); onLoad?.(e); }}
                style={{
                    ...style,
                    width: '100%',
                    height: '100%',
                    opacity: blur ? (ready ? 1 : 0) : 1,
                    transition: blur ? 'opacity .3s' : undefined,
                }}
                className={className}
                {...rest}
            />
        </span>
    );
});
