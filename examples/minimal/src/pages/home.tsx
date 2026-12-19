import type { PageConfig } from 'hedhop'
import { Link } from 'hedhop'

export default function HomePage() {
  return (
    <main className="page">
      <h1>Hedhop minimal example</h1>
      <p>This page is rendered on the server by a Hedhop RSC pipeline.</p>
      <p>
        <Link href="/about">Go to About</Link>
      </p>
    </main>
  )
}

export const config: PageConfig = {
  meta: {
    title: 'Home · Hedhop minimal example',
    description: 'A minimal Hedhop 2.0 application.',
  },
}
