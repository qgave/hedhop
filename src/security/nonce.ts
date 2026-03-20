import { AsyncLocalStorage } from 'node:async_hooks'

const storage = new AsyncLocalStorage<string | undefined>()
const NONCE_BYTES = 16

export const generateNonce = (): string => {
    const bytes = new Uint8Array(NONCE_BYTES)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export const getNonce = (): string | undefined => storage.getStore()

export const runWithNonce = <T>(nonce: string | undefined, callback: () => T): T => storage.run(nonce, callback)
