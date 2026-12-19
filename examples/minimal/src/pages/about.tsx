import type { PageConfig } from 'hedhop'
import { Link } from 'hedhop'

export default async function AboutPage() {
  const message = await Promise.resolve('Async Server Components work out of the box.')

  return (
    <main className="page">
      <h1>About</h1>
      <p>{message}</p>
      <p>
        <Link href="/">Back to Home</Link>
      </p>
    </main>
  )
}

export const config: PageConfig = {
  meta: {
    title: 'About · Hedhop minimal example',
    description: 'About the minimal Hedhop example.',
  },
}
