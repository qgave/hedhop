import type { APIHandler } from 'hedhop'

export const POST: APIHandler = async ({ request }) => {
    const body = await request.json().catch(() => null)
    return Response.json({ ok: true, body })
}
