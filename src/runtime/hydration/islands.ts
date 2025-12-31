export type DetectedIsland = {
    id: string
    path: string
    props: Record<string, unknown>
    strategy: 'eager' | 'visible' | 'idle' | 'interaction' | 'media'
}

export type DetectionOptions = {
    root?: Element
    selector?: string
}
