import type { PageMetadata } from '../../api/types/index';

export function updateDocumentMeta(metadata: PageMetadata): void {
    if (metadata.title) document.title = metadata.title;
    if (metadata.description) updateOrCreateMeta('description', metadata.description, 'name');
    if (metadata.ogImage) updateOrCreateMeta('og:image', metadata.ogImage, 'property');
    if (metadata.canonical) updateOrCreateLink('canonical', metadata.canonical);
    if (metadata.robots) updateOrCreateMeta('robots', metadata.robots, 'name');
}

function updateOrCreateMeta(name: string, content: string, attribute: 'name' | 'property'): void {
    let meta = document.querySelector(`meta[${attribute}="${name}"]`);
    if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute(attribute, name);
        document.head.appendChild(meta);
    }
    meta.setAttribute('content', content);
}

function updateOrCreateLink(rel: string, href: string): void {
    let link = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
    if (!link) {
        link = document.createElement('link');
        link.rel = rel;
        document.head.appendChild(link);
    }
    link.href = href;
}
