import type { ReactNode } from 'react'

export type ClientReference = {
    $$typeof: symbol
    $$id: string
    $$async: boolean
}

export type RSCPayload =
    | string
    | number
    | boolean
    | null
    | undefined
    | Date
    | RSCPayload[]
    | { [key: string]: RSCPayload }
    | Map<RSCPayload, RSCPayload>
    | Set<RSCPayload>
    | ClientReference
    | ReactNode

export type MetadataChunk = Record<string, unknown>

export type SerializedValue =
    | { k: 's'; v: string }
    | { k: 'n'; v: number }
    | { k: 'b'; v: boolean }
    | { k: 'u' }
    | { k: 'l' }
    | { k: 'd'; v: string }
    | { k: 'm'; v: [SerializedValue, SerializedValue][]; i?: number }
    | { k: 'e'; v: SerializedValue[]; i?: number }
    | { k: 'a'; v: SerializedValue[]; i?: number }
    | { k: 'o'; v: Record<string, SerializedValue>; i?: number }
    | { k: 'r'; id: string; props: SerializedValue }
    | { k: 'c'; type: string; props: SerializedValue; key: string | null }
    | { k: '$'; v: string }
    | { k: 'sym'; v: string }
    | { k: 'i'; v: string }
    | { k: 'x'; v: string; s?: string }
    | { k: '@'; id: number }
