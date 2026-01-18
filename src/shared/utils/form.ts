import { isSafeRelativeRedirectPath } from './redirect-target'

export interface ActionArgs {
    request: Request
    formData: FormData
    params: Record<string, string>
}

export interface ActionResult<T = unknown> {
    success: boolean
    data?: T
    error?: string
    fieldErrors?: Record<string, string[]>
}

export const redirect = (path: string, status = 303): Response => {
    if (!isSafeRelativeRedirectPath(path)) {
        throw new Error(`[Hedhop] Unsafe redirect path: "${path}". Redirects must be relative paths starting with /.`)
    }
    if (!Number.isInteger(status) || status < 300 || status > 399) {
        throw new Error(`[Hedhop] Unsafe redirect status: ${status}. Redirects must use a 3xx status.`)
    }
    return new Response(null, { status, headers: { Location: path } })
}

export const json = <T>(data: T, init?: ResponseInit): Response => {
    const headers = new Headers(init?.headers)
    if (!headers.has('content-type')) headers.set('Content-Type', 'application/json')
    return new Response(JSON.stringify(data), {
        ...init,
        headers
    })
}

export const parseFormData = async (request: Request): Promise<FormData> => {
    const contentType = request.headers.get('content-type') ?? ''
    if (contentType.includes('multipart/form-data') || contentType.includes('application/x-www-form-urlencoded')) {
        return request.formData()
    }
    throw new Error(`expected form submission, got: ${contentType || 'no content-type'}`)
}

export const validationError = (errors: Record<string, string[]>): ActionResult => ({ success: false, fieldErrors: errors })
