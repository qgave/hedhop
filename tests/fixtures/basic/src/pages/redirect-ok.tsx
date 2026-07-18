export default function RedirectOkPage() {
    return <main><h1>Redirect ok</h1></main>
}

export const config = {
    redirect: '/unicode/hello?from=redirect',
}
