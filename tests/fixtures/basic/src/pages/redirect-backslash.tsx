export default function RedirectBackslashPage() {
    return <main><h1>Redirect backslash</h1></main>
}

export const config = {
    redirect: '/\\evil.com',
}
