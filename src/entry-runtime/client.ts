// Internal client runtime wiring for the browser entrypoint.
import {
    createFromReadableStream,
    setServerCallback,
    encodeReply,
    createTemporaryReferenceSet,
} from '@vitejs/plugin-rsc/browser';
import { hydrateRoot, createRoot } from 'react-dom/client';
import { startTransition } from 'react';
import {
    setReactRoot,
    getReactRoot,
    initNavigation,
    navigate,
    announceRoute,
} from '../navigation/client';
import { globalDelegator } from '../navigation/delegator';
import { trackVitals } from '../monitoring/vitals';
import { registerServerActions } from './client/actions';
import { hydrateClient } from './client/bootstrap';
import { fetchRscPayload } from './client/fetch';
import { registerVitals } from './client/vitals';

export interface ClientEntryOptions {
    dev?: boolean;
}

export const startClientEntry = (options: ClientEntryOptions = {}): Promise<void> => {
    const dev = options.dev ?? false;

    registerServerActions({
        createFromReadableStream,
        setServerCallback,
        encodeReply,
        createTemporaryReferenceSet,
        navigate,
        getReactRoot,
        startTransition,
    });

    registerVitals(dev, trackVitals);

    return hydrateClient({
        dev,
        fetchPayload: () => fetchRscPayload({ createFromReadableStream }),
        hydrateRoot,
        createRoot,
        startTransition,
        setReactRoot,
        initNavigation,
        globalDelegator,
        announceRoute,
    });
};
