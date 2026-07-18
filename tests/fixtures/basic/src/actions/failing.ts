'use server'

export async function FailAction(): Promise<string> {
    throw new Error('fixture action boom')
}
