// ambient contract for the user app at <project-root>/src/app.tsx: default export = Skeleton + Router
declare module '/src/app' {
    import type { ComponentType } from 'react'
    import type { Router } from '../router/define'

    const Skeleton: ComponentType
    export default Skeleton
    export const router: Router
}
