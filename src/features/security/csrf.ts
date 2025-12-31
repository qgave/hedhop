import { randomBytes, createHmac, timingSafeEqual } from 'crypto';

const CSRF_TOKEN_LENGTH = 32;

function getSecret(): string {
    const secret = process.env.CSRF_SECRET;
    if (secret) return secret;
    if (process.env.NODE_ENV === 'production') {
        throw new Error('[Hedhop] CSRF_SECRET environment variable required (>32 chars)');
    }
    return 'dev-only-csrf-secret-do-not-use-in-production-12345';
}

export const generateCsrfToken = (): string =>
    randomBytes(CSRF_TOKEN_LENGTH).toString('hex');

export function generateSignedCsrfToken(): string {
    const token = generateCsrfToken();
    const signature = createHmac('sha256', getSecret()).update(token).digest('hex');
    return `${token}.${signature}`;
}

export function verifyCsrfToken(signedToken: string): boolean {
    const [token, signature] = signedToken.split('.');
    if (!token || !signature) return false;

    const expected = createHmac('sha256', getSecret()).update(token).digest('hex');
    const signatureBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);

    if (signatureBuffer.length !== expectedBuffer.length) return false;

    return timingSafeEqual(signatureBuffer, expectedBuffer);
}

export function getCsrfTokenFromRequest(request: Request): string | null {
    return request.headers.get('X-CSRF-Token');
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function validateCsrfToken(request: Request): boolean {
    if (SAFE_METHODS.has(request.method)) return true;

    const token = getCsrfTokenFromRequest(request);
    return token ? verifyCsrfToken(token) : false;
}

export async function csrfProtection(
    request: Request,
    handler: (request: Request) => Promise<Response>
): Promise<Response> {
    if (!validateCsrfToken(request)) {
        return new Response('CSRF token validation failed', { status: 403 });
    }
    return handler(request);
}

export function setCsrfCookie(response: Response): Response {
    const token = generateSignedCsrfToken();
    const newHeaders = new Headers(response.headers);
    newHeaders.append('Set-Cookie', `csrf-token=${token}; HttpOnly; Secure; SameSite=Strict; Path=/`);

    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: newHeaders,
    });
}
