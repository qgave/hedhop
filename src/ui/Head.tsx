import { getPageConfig, getRouteNonce } from '../request/context';
import { resolveMetadata, type TwitterMetadata } from '../navigation/metadata';

export type HeadProps = { children?: React.ReactNode };

const TwitterMeta = ({ twitter }: { twitter: TwitterMetadata | null }) => {
    if (!twitter) return null;
    return (
        <>
            <meta name="twitter:card" content={twitter.card} />
            {twitter.site && <meta name="twitter:site" content={twitter.site} />}
            {twitter.creator && <meta name="twitter:creator" content={twitter.creator} />}
            {twitter.title && <meta name="twitter:title" content={twitter.title} />}
            {twitter.description && <meta name="twitter:description" content={twitter.description} />}
            {twitter.image && <meta name="twitter:image" content={twitter.image} />}
        </>
    );
};

export const Head = ({ children }: HeadProps) => {
    const config = getPageConfig();
    const metadata = resolveMetadata(config.meta ?? config.metadata);
    const nonce = getRouteNonce();

    return (
        <head>
            {metadata.title && <title>{metadata.title}</title>}
            {metadata.description && <meta name="description" content={metadata.description} />}
            {metadata.keywords && <meta name="keywords" content={metadata.keywords} />}
            {metadata.themeColor && <meta name="theme-color" content={metadata.themeColor} />}
            {metadata.ogTitle && <meta property="og:title" content={metadata.ogTitle} />}
            {metadata.ogDescription && <meta property="og:description" content={metadata.ogDescription} />}
            {metadata.image && <meta property="og:image" content={metadata.image} />}
            {metadata.imageAlt && <meta property="og:image:alt" content={metadata.imageAlt} />}
            {metadata.ogUrl && <meta property="og:url" content={metadata.ogUrl} />}
            <meta property="og:type" content={metadata.ogType} />
            <TwitterMeta twitter={metadata.twitter} />
            {metadata.canonical && <link rel="canonical" href={metadata.canonical} />}
            {metadata.robots && <meta name="robots" content={metadata.robots} />}
            {nonce && <meta property="csp-nonce" content={nonce} />}
            {children}
        </head>
    );
};
