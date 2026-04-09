import type { HydrationStrategy } from './types.js'

export type DetectedIsland = {
    id: string
    path: string
    props: Record<string, unknown>
    strategy: HydrationStrategy
}

export type DetectionOptions = {
    root?: Element
    selector?: string
}
