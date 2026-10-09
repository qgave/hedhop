export { registerHydrationStrategy } from '../hydration/strategy-registry'

export {
    navigate,
    prefetch,
    onNavigate,
    isReady,
    getNavigationState,
    onNavigationStateChange,
} from '../navigation'

export { Router, route, layout, RouteBuilder, LayoutBuilder } from '../router/define'

export {
    useNavigationState,
    useParams,
    usePathname,
    usePendingNavigation,
    usePageView,
    useNavigationTiming,
    usePreloadLinks,
} from '../hooks'

export { defineConfig, defaults, HedhopConfigError } from '../config/public'

export { z } from 'zod'

export {
    brand,
    unbrand,
    routeParam,
    moduleRef,
    validateUUID,
    validateEmail,
    validateSlug,
    createTypeGuard,
} from '../types/branded'

export { VERSION } from '../shared/constants'
