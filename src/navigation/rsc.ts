'use client'

import type { ReactNode } from 'react';
import { parseResponseMetadata, type ResponseMetadata } from './response';
import { fetchRscWithRedirects } from './rsc-fetch';

export interface RscFetchResult {
    content: ReactNode
    redirected: boolean
    finalHref: string
    metadata: ResponseMetadata | null
}

export const fetchRscContent = async (
    href: string,
    signal?: AbortSignal,
    redirected = false
): Promise<RscFetchResult> => {
    const location = window.location;
    const metadataRef: { current: ResponseMetadata | null } = { current: null };
    const { payload, redirected: wasRedirected, finalHref } = await fetchRscWithRedirects({
        href,
        location,
        signal,
        redirected,
        // metadata rides with the payload, not global params; prefetches never touch the active route
        applyMetadata: (response) => {
            metadataRef.current = parseResponseMetadata(response);
        },
        decodePayload: async (body) => {
            // lazy: this module is imported during SSR too, and the browser runtime must stay out of the server graph
            const { createFromReadableStream } = await import('@vitejs/plugin-rsc/browser');
            return createFromReadableStream<{ root: ReactNode }>(body);
        },
        errorMessages: {
            status: (status, targetHref) => `Route failed: ${targetHref} (${status})`,
            unsafeRedirect: (target) => `Unsafe redirect target: ${target}`,
            tooManyRedirects: (targetHref) => `Too many redirects for ${targetHref}`,
        },
    });
    return { content: payload.root, redirected: wasRedirected, finalHref, metadata: metadataRef.current };
};
