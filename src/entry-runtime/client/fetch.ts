import { applyResponseMetadata } from '../../navigation/response';
import { fetchRscWithRedirects } from '../../navigation/rsc-fetch';
import type { RedirectLocation } from '../../shared/utils/redirect-target';
import type { InitialRscPayload } from './types';

export interface FetchRscPayloadOptions {
    createFromReadableStream: <T>(stream: ReadableStream<Uint8Array>) => Promise<T>;
    fetch?: typeof fetch;
    location?: RedirectLocation;
    applyMetadata?: (response: Response) => void;
}

export const fetchRscPayload = async (
    options: FetchRscPayloadOptions
): Promise<InitialRscPayload & { finalHref: string }> => {
    const location = options.location ?? window.location;
    const applyMetadata = options.applyMetadata ?? applyResponseMetadata;
    const { payload, finalHref } = await fetchRscWithRedirects<InitialRscPayload>({
        href: location.href,
        location,
        fetch: options.fetch,
        applyMetadata,
        decodePayload: (body) => options.createFromReadableStream<InitialRscPayload>(body),
    });
    return { ...payload, finalHref };
};
