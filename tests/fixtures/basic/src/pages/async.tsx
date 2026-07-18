export default async function AsyncPage() {
    await new Promise((resolve) => setTimeout(resolve, 50))
    return (
        <main>
            <h1>Async page</h1>
            <p>async-data</p>
        </main>
    )
}

export const config = { meta: { title: 'Async page' } }
