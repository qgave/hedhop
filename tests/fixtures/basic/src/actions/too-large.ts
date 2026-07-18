'use server'

export async function TooLargeAction(): Promise<string> {
    const error = new Error('Payload too large')
    error.name = 'PayloadTooLargeError'
    throw error
}
