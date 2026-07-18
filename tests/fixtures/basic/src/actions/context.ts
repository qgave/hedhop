'use server'

import { getRequest, requestContext } from 'hedhop/server'

export async function ActionUsesRequest(_formData?: FormData): Promise<Response> {
    const request = getRequest()
    const store = requestContext.getStore()
    return Response.json({
        url: request.url,
        method: request.method,
        params: store?.params ?? null,
        hasConfig: Boolean(store?.config),
        hasComponent: store?.component != null,
        hasNonce: typeof store?.nonce === 'string' && store.nonce.length > 0,
    })
}
