import type { PageMetadata } from '../types';

export type TwitterMetadata = {
    card: string
    site?: string
    creator?: string
    title?: string
    description?: string
    image?: string
};

type ResolvedMetadata = {
    title?: string
    description?: string
    ogTitle?: string
    ogDescription?: string
    image?: string
    imageAlt?: string
    ogUrl?: string
    ogType: string
    canonical?: string
    robots?: string
    themeColor?: string
    keywords?: string
    twitter: TwitterMetadata | null
};

const hasAnyValue = (values: Array<string | undefined>): boolean =>
    values.some((value) => Boolean(value));

const resolveTwitterMetadata = (
    metadata: PageMetadata | undefined,
    title: string | undefined,
    description: string | undefined
): TwitterMetadata | null => {
    const hasTwitterMetadata = hasAnyValue([
        metadata?.twitterCard,
        metadata?.twitterSite,
        metadata?.twitterCreator,
        metadata?.twitterTitle,
        metadata?.twitterDescription,
        metadata?.twitterImage,
    ]);
    if (!hasTwitterMetadata) return null;

    const hasImage = Boolean(metadata?.twitterImage || metadata?.ogImage);
    return {
        card: metadata?.twitterCard ?? (hasImage ? 'summary_large_image' : 'summary'),
        site: metadata?.twitterSite,
        creator: metadata?.twitterCreator,
        title: metadata?.twitterTitle ?? title,
        description: metadata?.twitterDescription ?? description,
        image: metadata?.twitterImage ?? metadata?.ogImage,
    };
};

export const resolveMetadata = (metadata: PageMetadata | undefined): ResolvedMetadata => {
    const title = metadata?.title;
    const description = metadata?.description;
    return {
        title,
        description,
        ogTitle: metadata?.ogTitle ?? title,
        ogDescription: metadata?.ogDescription ?? description,
        image: metadata?.ogImage,
        imageAlt: metadata?.ogImageAlt,
        ogUrl: metadata?.ogUrl,
        ogType: metadata?.ogType ?? metadata?.type ?? 'website',
        canonical: metadata?.canonical,
        robots: metadata?.robots,
        themeColor: metadata?.themeColor,
        keywords: metadata?.keywords,
        twitter: resolveTwitterMetadata(metadata, title, description),
    };
};
