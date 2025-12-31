import { getPageConfig } from '../../runtime/core/context';

export type HeadProps = { children?: React.ReactNode };

export function Head({ children }: HeadProps) {
    const { metadata } = getPageConfig();
    return (
        <>
            <meta charSet="UTF-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1.0" />
            {metadata?.title && <title>{metadata.title}</title>}
            {metadata?.description && <meta name="description" content={metadata.description} />}
            {children}
        </>
    );
}
