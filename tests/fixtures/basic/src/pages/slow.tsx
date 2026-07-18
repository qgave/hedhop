import { Suspense } from 'react'

async function SlowData() {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return <p>slow-data</p>
}

export default function SlowPage() {
    return (
        <main>
            <h1>Slow page</h1>
            <Suspense fallback={<p>loading-data</p>}>
                <SlowData />
            </Suspense>
        </main>
    )
}
export const config = { meta: { title: 'Slow page' } }
