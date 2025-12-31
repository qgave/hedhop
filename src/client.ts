export {
    navigate,
    prefetch,
    onNavigate,
    isReady,
    getNavigationState,
    onNavigationStateChange,
    setReactRoot,
    getReactRoot
} from './runtime/router/client';

export {
    useNavigationState,
    useParams,
    usePathname,
    usePendingNavigation
} from './api/hooks';

export type { NavigationState, PageParams } from './api/types';

import { registerRuntimeParamsHook } from './api/hooks/ParamsContext';
import { useParams as useRuntimeParams } from './runtime/client/hooks';

if (typeof window !== 'undefined') {
    registerRuntimeParamsHook(useRuntimeParams);
}

export { initRuntime, getRuntime } from './runtime/hydration/micro';
export type { HydrationStrategy } from './runtime/hydration/micro';
export { globalDelegator } from './runtime/router/delegator';
export { updateDocumentMeta } from './engine/router/meta';
export { trackVitals } from './features/monitoring/index';
