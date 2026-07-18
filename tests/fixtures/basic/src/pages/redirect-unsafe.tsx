export default function RedirectUnsafePage() {
    return <main><h1>Redirect unsafe</h1></main>
}

export const config = {
    redirect: '//evil.com',
}
