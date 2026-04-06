'use client'

import type { PageMetadata } from '../types';
import { resolveMetadata } from './metadata';

const updateOrCreateMeta = (name: string, content: string | undefined, attribute: 'name' | 'property'): void => {
    const existing = Array.from(document.head.querySelectorAll(`meta[${attribute}="${name}"]`));
    if (content === undefined || content === '') {
        existing.forEach((element) => element.remove());
        return;
    }
    for (let index = 1; index < existing.length; index++) existing[index].remove();
    const first = existing[0];
    if (first) {
        first.setAttribute('content', content);
        return;
    }
    const meta = document.createElement('meta');
    meta.setAttribute(attribute, name);
    meta.setAttribute('content', content);
    document.head.appendChild(meta);
};

const updateOrCreateLink = (rel: string, href: string | undefined): void => {
    const existing = Array.from(document.head.querySelectorAll<HTMLLinkElement>(`link[rel="${rel}"]`));
    if (href === undefined || href === '') {
        existing.forEach((element) => element.remove());
        return;
    }
    for (let index = 1; index < existing.length; index++) existing[index].remove();
    const first = existing[0];
    if (first) {
        first.href = href;
        return;
    }
    const link = document.createElement('link');
    link.rel = rel;
    link.href = href;
    document.head.appendChild(link);
};

export const updateDocumentMeta = (metadata: PageMetadata): void => {
    const resolved = resolveMetadata(metadata);

    document.title = resolved.title ?? '';
    updateOrCreateMeta('description', resolved.description, 'name');
    updateOrCreateMeta('keywords', resolved.keywords, 'name');
    updateOrCreateMeta('theme-color', resolved.themeColor, 'name');
    updateOrCreateMeta('og:title', resolved.ogTitle, 'property');
    updateOrCreateMeta('og:description', resolved.ogDescription, 'property');
    updateOrCreateMeta('og:image', resolved.image, 'property');
    updateOrCreateMeta('og:image:alt', resolved.imageAlt, 'property');
    updateOrCreateMeta('og:url', resolved.ogUrl, 'property');
    updateOrCreateMeta('og:type', resolved.ogType, 'property');
    updateOrCreateMeta('twitter:card', resolved.twitter?.card, 'name');
    updateOrCreateMeta('twitter:site', resolved.twitter?.site, 'name');
    updateOrCreateMeta('twitter:creator', resolved.twitter?.creator, 'name');
    updateOrCreateMeta('twitter:title', resolved.twitter?.title, 'name');
    updateOrCreateMeta('twitter:description', resolved.twitter?.description, 'name');
    updateOrCreateMeta('twitter:image', resolved.twitter?.image, 'name');
    updateOrCreateMeta('robots', resolved.robots, 'name');
    updateOrCreateLink('canonical', resolved.canonical);
};
