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

function isRelativePath(path: string): boolean {
    if (!path.startsWith('/') || path.startsWith('//')) return false
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return false
    return true
}

export function redirect(path: string, status = 303): Response {
    if (!isRelativePath(path)) {
        throw new Error(`[Hedhop] Unsafe redirect path: "${path}". Redirects must be relative paths starting with /.`)
    }
    return new Response(null, { status, headers: { Location: path } })
}

export function json<T>(data: T, init?: ResponseInit): Response {
    return new Response(JSON.stringify(data), {
        ...init,
        headers: { 'Content-Type': 'application/json', ...init?.headers }
    })
}

export async function parseFormData(request: Request): Promise<FormData> {
    const contentType = request.headers.get('content-type') ?? ''
    if (contentType.includes('multipart/form-data') || contentType.includes('application/x-www-form-urlencoded')) {
        return request.formData()
    }
    throw new Error(`expected form submission, got: ${contentType || 'no content-type'}`)
}

export function validationError(errors: Record<string, string[]>): ActionResult {
    return { success: false, fieldErrors: errors }
}
