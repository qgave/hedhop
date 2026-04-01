'use client'

import type { PageParams } from '../types';
import { setCurrentParams } from './params';

/** @internal */
export const parseHeaderJson = <T,>(raw: string): T => {
    try {
        return JSON.parse(raw) as T;
    } catch {
        return JSON.parse(decodeURIComponent(raw)) as T;
    }
};

export interface ResponseMetadata {
    params: PageParams;
}

export const parseResponseMetadata = (response: Response): ResponseMetadata | null => {
    // Head metadata gets reconciled when the RSC document root renders
    const paramsHeader = response.headers.get('X-Hedhop-Params');
    if (!paramsHeader) {
        return { params: {} };
    }
    try {
        return { params: parseHeaderJson<PageParams>(paramsHeader) };
    } catch {
        return null;
    }
};

export const applyResponseMetadata = (response: Response): void => {
    const metadata = parseResponseMetadata(response);
    if (metadata) setCurrentParams(metadata.params);
};
